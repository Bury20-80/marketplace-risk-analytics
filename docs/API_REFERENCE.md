# Dokumentacja REST API (`server.ts`)

Serwer Express (`server.ts`) działa na porcie `3000` (konfigurowalnym przez `PORT`). W trybie deweloperskim montuje `vite.middlewares` (`hmr: false`), a w trybie produkcyjnym (`NODE_ENV=production`) serwuje zbudowany pakiet SPA z katalogu `dist/`.

Wszystkie odpowiedzi używają `Content-Type: application/json`, a limit ciała żądania wynosi `1mb`.

---

## Przegląd endpointów

| Metoda | Ścieżka | Cel |
|---|---|---|
| `GET` | `/api/health` | Healthcheck serwisu (używany przez Docker `HEALTHCHECK`) |
| `GET` | `/api/fx/brl-pln` | Kurs LIVE BRL/PLN z publicznego API NBP (Table A) z cache 15 min i fallbackiem |
| `GET` | `/api/state` | Pełny stan platformy dla wybranego scenariusza (KPI, 60d szereg, 8 kontraktów, incydenty) |
| `POST` | `/api/pipeline/run` | Uruchomienie idempotentnego UPSERT loadera po `order_id` |
| `POST` | `/api/triage` | Grounded AI Triage (Gemini Structured Outputs + Numeric Verifier + retry/fallback) |
| `POST` | `/api/incidents/:id/decision` | Zapis decyzji Human-in-the-Loop (HITL) w trwałym logu audytowym |
| `GET` | `/api/audit-log` | Pobranie historii zapisanych decyzji HITL |
| `POST` | `/api/evals/run` | Uruchomienie 25-przypadkowego suite'u ewaluacji AI |

---

## Szczegóły endpointów

### 1. `GET /api/health`
Zwraca stan gotowości serwera oraz informację (boolean), czy po stronie serwera skonfigurowano `GEMINI_API_KEY`.

**Odpowiedź `200 OK`:**
```json
{
  "status": "ok",
  "service": "olist-opsguard-ai",
  "geminiConfigured": false
}
```

---

### 2. `GET /api/fx/brl-pln`
Pobiera aktualny kurs średni `BRL/PLN` z publicznego API NBP:
- Pierwsza próba: `https://api.nbp.pl/api/exchangerates/rates/A/BRL/?format=json`
- Zapasowa tabela: `https://api.nbp.pl/api/exchangerates/tables/A/?format=json`
- Timeout zapytania: `4000 ms` (`AbortSignal.timeout(4000)`).
- Cache w pamięci: `15 minut` (`FX_CACHE_TTL_MS`).
- Bezpieczny fallback przy timeoutcie/offline: `rate: 0.7142`, `source: "fallback"`.

**Odpowiedź `200 OK`:**
```json
{
  "currencyPair": "BRL/PLN",
  "rate": 0.7315,
  "effectiveDate": "2026-12-29",
  "tableNo": "251/A/NBP/2026",
  "source": "nbp-live",
  "fetchedAt": "2026-12-29T21:57:28.120Z"
}
```

---

### 3. `GET /api/state?scenario=<SCENARIO>`
Generuje deterministyczny stan 60-dniowego strumienia Olist dla podanego scenariusza, przelicza wszystkie 8 kontraktów Data Quality oraz detektor Z-score/IQR.

- **Parametr query `scenario`** (opcjonalny, domyślnie `BASELINE`):
  `BASELINE` | `TIMESTAMP_CORRUPTION` | `PAYMENT_GATEWAY_OUTAGE` | `INGESTION_VOLUME_DROP` | `SELLER_SLA_COLLAPSE`
  *(Nieznane wartości bezpiecznie wracają do `BASELINE`.)*

**Odpowiedź `200 OK` (skrót struktury):**
```json
{
  "scenario": "TIMESTAMP_CORRUPTION",
  "generatedAt": "2026-06-15T18:00:00.000Z",
  "latestIngestionTimestamp": "2026-06-15T16:48:00.000Z",
  "freshnessHours": 1.2,
  "summary": {
    "totalOrders": 9277,
    "latestDailyGmvBrl": 37405.12,
    "onTimeRatePct": 92.96,
    "highRiskSellerCount": 14,
    "corruptedTimestampRows": 1292,
    "valueAtRiskReportedBrl": 177000,
    "valueAtRiskCorrectedBrl": 163000
  },
  "benchmark": { "...": "OLIST_HISTORICAL_BENCHMARK" },
  "dailySeries": [ { "date": "2026-04-17", "gmvBrl": 38210.4, "zScoreGmv": null, "isAnomaly": false } ],
  "contracts": { "passedCount": 7, "failedCount": 1, "totalCount": 8, "scoreLabel": "7/8 PASS", "contracts": [] },
  "incidents": [ { "id": "INC-DQ-TS-2026-06-15", "severity": "CRITICAL", "category": "DATA_QUALITY_TIMESTAMP" } ],
  "detectionStats": { "totalDaysEvaluated": 60, "anomalyDaysCount": 1, "llmCallsAvoidedPct": 99.79 },
  "pipelineStatus": { "runCount": 1, "incomingRows": 9289, "duplicatesBlocked": 0, "storedUniqueOrders": 9289 },
  "topRiskSellers": []
}
```

---

### 4. `POST /api/pipeline/run`
Uruchamia idempotentny UPSERT batch zamówień w `IdempotentOrderLoader` po kluczu głównym `order_id`.

**Żądanie:**
```json
{
  "scenario": "BASELINE"
}
```

**Odpowiedź `200 OK`:**
```json
{
  "runCount": 2,
  "incomingRows": 9289,
  "insertedRows": 0,
  "updatedRows": 9289,
  "duplicatesBlocked": 0,
  "storedUniqueOrders": 9289,
  "idempotentVerified": true
}
```

---

### 5. `POST /api/triage`
Wykonuje uziemioną diagnozę AI wyłącznie na zweryfikowanym obiekcie `Incident` zawierającym `sqlMetricsSnapshot`.

**Żądanie:**
```json
{
  "incident": {
    "id": "INC-DQ-TS-2026-06-15",
    "title": "Timestamp corruption: 1292 deliveries recorded before order creation",
    "severity": "CRITICAL",
    "category": "DATA_QUALITY_TIMESTAMP",
    "detectedAt": "2026-06-15T18:00:00.000Z",
    "detectionMethod": "Data Contract FAIL (delivered_after_created_timestamp)",
    "scenario": "TIMESTAMP_CORRUPTION",
    "affectedLayer": "Staging (stg_orders) -> Marts (mart_seller_risk)",
    "failedContracts": ["delivered_after_created_timestamp"],
    "sqlMetricsSnapshot": {
      "corrupted_timestamp_rows": 1292,
      "reported_var_brl": 177000,
      "corrected_var_brl": 163000,
      "var_discrepancy_brl": 14000
    }
  }
}
```

**Błędy walidacji (`400 Bad Request`):** brak wymaganych pól (`id`, `title`, `severity`, `category`, `sqlMetricsSnapshot`).

**Odpowiedź `200 OK`:**
```json
{
  "category": "DATA_QUALITY_TIMESTAMP",
  "severity": "CRITICAL",
  "rootCauseSummary": "Data contract failure detected on 1292 rows where delivery timestamps precede order creation, distorting Value at Risk from R$177000 to R$163000 (discrepancy R$14000).",
  "citedMetrics": { "corrupted_timestamp_rows": 1292, "reported_var_brl": 177000, "corrected_var_brl": 163000, "var_discrepancy_brl": 14000 },
  "recommendedAction": "Quarantine the 1292 affected orders in stg_orders, re-run dbt build after timestamp patch, and republish mart_seller_risk with corrected VaR of R$163000.",
  "draftAlertMessage": "[CRITICAL] Olist Data Quality Alert (INC-DQ-TS-2026-06-15): 1292 rows failed delivered_after_created_timestamp. Reported VaR R$177000 vs corrected R$163000. Quarantine in stg_orders required before downstream refresh.",
  "groundingAudit": {
    "passed": true,
    "hallucinationRate": 0,
    "totalNumbersChecked": 9,
    "verifiedNumbers": [ { "rawToken": "1292", "parsedValue": 1292, "matchedMetricKey": "corrupted_timestamp_rows", "matchedMetricValue": 1292, "status": "VERIFIED" } ],
    "ungroundedNumbers": []
  },
  "engineMode": "deterministic-verified",
  "latencyMs": 1,
  "estimatedCostUsd": 0
}
```

---

### 6. `POST /api/incidents/:id/decision`
Zapisuje decyzję operatora HITL w trwałym pliku `data/hitl_audit_log.json`.

- **Walidacja parametru `:id`**: musi pasować do `/^[A-Za-z0-9_-]{3,80}$/`.
- **Walidacja pola `decision`**: dokładnie `"APPROVE_DISPATCH"` lub `"MARK_FALSE_POSITIVE"`.
- **Ograniczenia długości**: `note <= 400 znaków`, `incidentTitle <= 200`, `operator <= 60`.

**Żądanie:**
```json
{
  "decision": "APPROVE_DISPATCH",
  "note": "Verified 1,292 corrupted timestamps in stg_orders; dispatching to Slack #data-ops.",
  "incidentTitle": "Timestamp corruption: 1292 deliveries recorded before order creation",
  "category": "DATA_QUALITY_TIMESTAMP",
  "severity": "CRITICAL",
  "operator": "Data Ops On-Call"
}
```

**Odpowiedź `201 Created`:**
```json
{
  "record": {
    "auditId": "AUD-M5X9K1-A2B3",
    "incidentId": "INC-DQ-TS-2026-06-15",
    "decision": "APPROVE_DISPATCH",
    "operator": "Data Ops On-Call",
    "decidedAt": "2026-12-29T21:57:40.000Z"
  },
  "auditLog": [ "..." ]
}
```

---

### 7. `GET /api/audit-log`
Zwraca listę zapisanych decyzji HITL (od najnowszej, maks. 200 rekordów).

**Odpowiedź `200 OK`:** `{ "auditLog": [ ... ] }`

---

### 8. `POST /api/evals/run`
Uruchamia pełny 25-przypadkowy Golden Eval Suite.

**Żądanie (opcjonalne):** `{ "useLiveLlm": false }`

**Odpowiedź `200 OK`:** pełny obiekt `EvalSuiteReport` (z `classificationAccuracyPct`, `numericHallucinationRatePct`, `p50LatencyMs`, `p95LatencyMs`, `estimatedCostPer1000AlertsUsd`, `tokenSavingsFromZScoreGatePct`, `categoryBreakdown` oraz 25-elementową tablicą `results`).
