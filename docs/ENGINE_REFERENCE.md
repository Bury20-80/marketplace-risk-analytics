# Referencja Silnika TypeScript (`src/engine/`)

Wszystkie moduły rdzenia są czystym, deterministycznym kodem TypeScript niezależnym od warstwy React, co umożliwia szybkie testowanie jednostkowe (`node:test`), wywoływanie z serwera Express (`server.ts`) oraz uruchamianie w CI (`npm run evals`).

---

## 1. `src/engine/olistDataset.ts`

Deterministyczny generator 60-dniowego strumienia zamówień Olist oraz wstrzykiwacz 4 scenariuszy awarii produkcyjnych.

### Eksportowane stałe i typy
- `FailureScenarioId`: `'BASELINE' | 'TIMESTAMP_CORRUPTION' | 'PAYMENT_GATEWAY_OUTAGE' | 'INGESTION_VOLUME_DROP' | 'SELLER_SLA_COLLAPSE'`
- `RiskTier`: `'HIGH' | 'MEDIUM' | 'LOW' | 'WATCH'`
- `OLIST_HISTORICAL_BENCHMARK`: stałe referencyjne oryginalnego projektu (`R$15,418,394.83`, `3,095` sprzedawców, `14` HIGH-risk, `93.15%` on-time, `ρ = -0.45`, korekta VaR `R$177K -> R$163K`, `1,292` uszkodzone dostawy).
- `OrderFactRow` (`int_order_facts` — 1 wiersz/zamówienie) oraz `SellerOrderFactRow` (`int_seller_order_facts` — `order_id × seller_id`).

### Kluczowe funkcje
| Funkcja | Sygnatura | Opis |
|---|---|---|
| `generateOlistDataset` | `(scenario?: FailureScenarioId, referenceIsoDate?: string) => OlistDatasetSnapshot` | Generuje deterministyczny (PRNG Mulberry32, seed `99441`) 60-dniowy zestaw ~9,300 zamówień, 120 profili sprzedawców (w tym dokładnie 14 HIGH-risk), tabelę `intOrderFacts`, `intSellerOrderFacts`, agregaty `sellerMetrics` oraz szeregi dzienne `dailySeries`. |
| `computeSpearmanRho` | `(xs: number[], ys: number[]) => number` | Oblicza dokładną korelację rang Spearmana z uśrednianiem remisów (average tie ranking). |

### 4 scenariusze wstrzykiwania awarii
1. **`TIMESTAMP_CORRUPTION`**: Wstrzykuje dokładnie **1,292** dostawy z `order_delivered_customer_date < order_purchase_timestamp` w ostatnich 12 dniach okna, raportując rozbieżność VaR `R$177,000 -> R$163,000` (`varDiscrepancyBrl = 14,000`).
2. **`PAYMENT_GATEWAY_OUTAGE`**: Podnosi `failed_payment_rate` do ~18.4% w ostatnich 2 dniach, zeruje `paymentValue` dla nieudanych autoryzacji (powodując FAIL kontraktu płatności) oraz obniża dzienny GMV (Z-score `< -2.5`).
3. **`INGESTION_VOLUME_DROP`**: Odcina region `SP` (~41% wolumenu) w ostatnim dniu strumienia (spadek wolumenu `> 35%`) oraz podnosi `freshnessHours` do `29.4h` (`>= 24h`).
4. **`SELLER_SLA_COLLAPSE`**: Degraduje topowego sprzedawcę `seller_low_001` w ostatnich 7 dniach poniżej progu 72% terminowości (~63–65% on-time) oraz obniża jego średnią ocenę z `4.48` w okolice `2.65`.

---

## 2. `src/engine/dataContracts.ts`

Warstwa idempotentnego ładowania oraz 8 twardych kontraktów Data Quality.

### `IdempotentOrderLoader`
Klasa utrzymująca w pamięci mapę zamówień indeksowaną kluczem głównym `order_id`:
- `upsertBatch(orders: OrderFactRow[]): IdempotentLoadResult` — wykonuje deterministyczny UPSERT; ponowne uruchomienie na tym samym batchu aktualizuje rekordy w miejscu (`insertedRows: 0`, `updatedRows: N`, `duplicatesBlocked: 0`, niezmienione `storedUniqueOrders`).
- `getAll()`, `size()`, `reset()`.

### `runDataContracts(dataset: OlistDatasetSnapshot): DataContractsReport`
Wykonuje wszystkie 8 testów jakości i zwraca dla każdego regułę SQL, warstwę, liczbę błędnych wierszy oraz status `PASS | FAIL`:

| # | ID kontraktu | Warstwa | Warunek PASS |
|---|---|---|---|
| 1 | `unique_not_null_order_id` | Intermediate | 0 wartości `NULL` i 0 duplikatów `order_id` w `int_order_facts` |
| 2 | `delivered_after_created_timestamp` | Staging | 0 wierszy, gdzie `order_delivered_customer_date < order_purchase_timestamp` |
| 3 | `payment_matches_order_total` | Intermediate | `|payment_value - order_gmv| <= R$0.05` |
| 4 | `positive_item_gmv` | Staging | `seller_order_gmv > 0` dla wszystkich pozycji w `int_seller_order_facts` |
| 5 | `seller_referential_integrity` | Intermediate | 100% kluczy `seller_id` istnieje w wymiarze `sellers` |
| 6 | `daily_volume_drop_lt_30pct` | Raw | Dzienny spadek zamówień vs średnia 14-dniowa `< 30.0%` |
| 7 | `freshness_under_24h` | Raw | Opóźnienie ingestii `< 24.0` godziny |
| 8 | `schema_contract_valid` | Marts | Poprawne typy kolumn i 2-znakowe kody stanów Brazylii |

---

## 3. `src/engine/anomalyDetector.ts`

Deterministyczny silnik wykrywania anomalii i budowania obiektów `Incident`.

### Kluczowe funkcje
- `computeRollingZScores(values: number[], windowSize = 14)` — dla każdego dnia `i >= 14` oblicza kroczącą średnią, odchylenie standardowe i `zScore = (val - mean) / std`.
- `computeIqrBounds(values: number[])` — oblicza kwartyle `Q1`, `Q3`, `IQR = Q3 - Q1` oraz dolną/górną granicę odstającą (`Q1 - 1.5 * IQR`, `Q3 + 1.5 * IQR`).
- `detectAnomaliesAndIncidents(dataset, contractsReport): DetectionResult` — anotuje 60-dniowy szereg czasowy (`DailyAnomalyPoint[]`), generuje listę `Incident[]` (z `sqlMetricsSnapshot` jako jedynym źródłem prawdy dla AI) i wylicza oszczędność wywołań LLM (`llmCallsAvoidedPct`).

### Kategorie incydentów (`IncidentCategory`)
- `DATA_QUALITY_TIMESTAMP`
- `PAYMENT_OUTAGE`
- `SELLER_SLA_RISK`
- `PIPELINE_VOLUME_DROP`
- `FALSE_POSITIVE_SEASONAL`

---

## 4. `src/engine/numericGrounding.ts`

Krytyczny strażnik blokujący halucynacje liczbowe w odpowiedziach LLM.

### `verifyNumericGrounding(aiText, allowedMetrics, toleranceRatio = 0.005): NumericGroundingAudit`
1. **Oczyszczanie identyfikatorów (`stripNonMetricTokens`)**: usuwa daty ISO (`2026-06-15`), znaczniki czasu i identyfikatory techniczne (`INC-DQ-TS-2026-06-15`, `seller_low_001`), aby nie generować fałszywych alarmów.
2. **Ekstrakcja tokenów liczbowych (`extractNumbersFromString`)**: rozpoznaje kwoty z prefiksami walut (`R$177K`, `R$15.42M`, `R$177000`, `PLN 45,200.50`), procenty (`18.4%`, `93.15%`), liczby z separatorami tysięcy (`1,292`) oraz liczby ujemne (`-0.45`, `-3.6`).
3. **Budowa zbioru dozwolonych wartości (`buildAllowedNumbers`)**: pobiera wszystkie liczby ze słownika `allowedMetrics` (wraz z wartością bezwzględną dla ujemnych wskaźników oraz konwersją ułamka `(0, 1]` na procent, gdy klucz zawiera `rate`/`share`/`ratio`).
4. **Weryfikacja z tolerancją 0.5%**: dla każdej liczby sprawdza `|candidate - reference| / |reference| <= 0.005` (dla `0`: `|candidate| <= 0.005`).
5. **Wynik**: zwraca `{ passed, hallucinationRate, totalNumbersChecked, verifiedNumbers, ungroundedNumbers }`.

---

## 5. `src/engine/triageEngine.ts`

Warstwa uziemionej diagnozy AI (Gemini Structured Outputs + 1 retry + deterministyczny fallback).

### `runGroundedTriage(incident: Incident, options?: TriageOptions): Promise<TriageResult>`
- Wywołuje `GoogleGenAI` (`@google/genai`) przez **Interactions API** (`ai.interactions.create`) na modelu `gemini-helium` z `store: false`, `thinking_level: "low"` oraz twardym schematem JSON (`response_format: { type: "text", mime_type: "application/json", schema }`).
- Przepuszcza połączony tekst (`rootCauseSummary`, `recommendedAction`, `draftAlertMessage`) przez `verifyNumericGrounding()`.
- Jeśli `groundingAudit.passed === false`: wykonuje **1 automatyczny retry**, dołączając listę odrzuconych liczb do promptu.
- Jeśli druga próba również nie przejdzie audytu (lub brak `GEMINI_API_KEY` / limit API): bezpiecznie przełącza się na `buildDeterministicTriage()`, cytując wyłącznie liczby z `incident.sqlMetricsSnapshot` (`engineMode: 'deterministic-verified'`).

---

## 6. Moduły ewaluacji (`goldenEvalDataset.ts`, `evalRunner.ts`, `evalCli.ts`)

- **`GOLDEN_EVAL_DATASET`**: 25 realistycznych przypadków testowych (po 5 w każdej z 5 kategorii, w tym 5 przypadków `FALSE_POSITIVE_SEASONAL`, które silnik musi odrzucić jako niekrytyczne).
- **`runEvalSuite(cases?, options?)`**: uruchamia pełny triage + `verifyNumericGrounding` na 25 przypadkach i zwraca `EvalSuiteReport` z 4 kluczowymi metrykami (`classificationAccuracyPct`, `numericHallucinationRatePct`, `p95LatencyMs`, `estimatedCostPer1000AlertsUsd`) oraz oszczędnością tokenów z bramki Z-score (`tokenSavingsFromZScoreGatePct = 97.5%`).
- **`formatEvalReportMarkdown(report)`**: generuje raport Markdown gotowy do eksportu z UI lub CLI.
- **`evalCli.ts`** (`npm run evals`): drukuje podsumowanie, obsługuje flagi `--markdown` i `--json`, oraz kończy proces kodem `1` jeśli `numericHallucinationRatePct !== 0` lub `classificationAccuracyPct < 90`.

---

## 7. `src/engine/auditStore.ts` i `src/engine/opsguard.test.ts`

- **`auditStore.ts`**: trwały zapis decyzji HITL do `data/hitl_audit_log.json` (maks. 200 najnowszych wpisów) z kontrolą ścieżki (`assertSafePath`).
- **`opsguard.test.ts`**: 13 testów jednostkowych `node:test` weryfikujących:
  1. Zachowanie obu ziarnistości i uzgodnienie GMV.
  2. Dokładność korelacji Spearmana.
  3. Idempotentność `IdempotentOrderLoader` (0 duplikatów przy powtórnym przebiegu).
  4. 8/8 PASS na `BASELINE`.
  5. FAIL `delivered_after_created_timestamp` (1,292 wiersze, VaR `177K -> 163K`) w `TIMESTAMP_CORRUPTION`.
  6. FAIL kontraktów w `PAYMENT_GATEWAY_OUTAGE` oraz `INGESTION_VOLUME_DROP`.
  7. Wykrywanie naruszeń dla pozostałych 4 kontraktów strukturalnych.
  8. Rolling 14-day Z-score `< -2.5` i IQR outlier.
  9. Generowanie obiektów `Incident` dla wszystkich 4 awarii i `0` dla `BASELINE`.
  10. `verifyNumericGrounding` — PASS dla prawdziwych metryk SQL (w tym `R$177K`, `1,292`, `93.15%`).
  11. `verifyNumericGrounding` — FAIL dla zmyślonych liczb (`48.5%`, `R$412K`).
  12. 25-przypadkowy `runEvalSuite` (`accuracy >= 92%`, `hallucinationRate === 0`, 5/5 odrzuconych false positives).
  13. End-to-end `runGroundedTriage` na incydencie `TIMESTAMP_CORRUPTION`.
