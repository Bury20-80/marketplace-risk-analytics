# Przewodnik Frontendu (`src/`)

Interfejs użytkownika został zaprojektowany w ciemnej estetyce inżynierskiej (styl Datadog / Linear) przy użyciu **React 19**, **TypeScript**, **Tailwind CSS v4** oraz **Recharts**.

---

## 1. System wizualny i typografia (`index.html`, `src/index.css`)

- **Paleta 60-30-10**:
  - Tło główne (60%): `#0B0F17` (głęboki ciemny grafit).
  - Powierzchnie strukturalne (30%): `#0D1320` (sidebar, wiersze nagłówków, bloki kodu), `#111827` (sekcje robocze) z subtelną ramką `1px solid #1E293B`.
  - Akcenty i stany danych (10%): `#3B82F6` (główne akcje i aktywne wskazania), `#22C55E` (PASS / on-time), `#F59E0B` (HIGH / ostrzeżenie), `#EF4444` (CRITICAL / FAIL / markery anomalii). Stany nigdy nie polegają wyłącznie na kolorze — zawsze towarzyszy im jawna etykieta tekstowa.
- **Typografia**:
  - Nagłówki: `Plus Jakarta Sans` (`--font-display`, `text-wrap: balance`).
  - Tekst roboczy: `Public Sans` (`--font-sans`).
  - Dane, kwoty, procenty, SQL i Z-score: `JetBrains Mono` (`--font-mono`) + `.tabular-nums` (`font-variant-numeric: tabular-nums`) dla stabilnego wyrównania kolumn bez skakania layoutu.

---

## 2. Architektura stanu (`src/App.tsx` i `src/types/api.ts`)

`App.tsx` pełni rolę jedynego kontenera stanu platformy i synchronizuje dane z backendem:

| Stan w `App.tsx` | Źródło API | Opis |
|---|---|---|
| `activeTab` | Lokalny (`'overview' \| 'contracts' \| 'triage' \| 'evals' \| 'architecture'`) | Aktywna zakładka w bocznej nawigacji; zmiana automatycznie przewija okno na górę (`window.scrollTo({ top: 0 })`). |
| `scenario` & `state` | `GET /api/state?scenario=...` | Aktualny snapshot 60-dniowy, 8 kontraktów, lista incydentów i top sprzedawców ryzyka. |
| `fx` | `GET /api/fx/brl-pln` | Kurs LIVE BRL/PLN z API NBP wraz z datą tabeli i źródłem (`nbp-live` / `nbp-cache` / `fallback`). |
| `pipelineResult` | `POST /api/pipeline/run` | Licznik uruchomień, rekordów przetworzonych oraz potwierdzenie `Duplicates blocked: 0`. |
| `auditLog` | `GET /api/audit-log`, `POST /api/incidents/:id/decision` | Trwała historia decyzji HITL. |
| `evalReport` | `POST /api/evals/run` | Wyniki 25-przypadkowego suite'u ewaluacji AI. |

### Responsywność (Desktop + Mobile)
- Na desktopie (`>= 1024px`) widoczny jest stały pasek boczny (`w-64 sticky top-0 h-screen`).
- Na mobile (`< 1024px`) nawigacja przełącza się w wysuwany drawer otwierany przyciskiem `Menu` w górnym pasku, a tabele wykorzystują `overflow-x-auto`, utrzymując `0 px` poziomego przewijania całej strony (`scrollWidth === clientWidth`).

---

## 3. Opis 5 komponentów zakładek (`src/components/`)

### 3.1. `OverviewTab.tsx` — *Overview & Revenue Radar*
- **4 karty KPI**:
  1. `Daily GMV (Latest)` w `R$` + przeliczenie na żywo w `PLN` według kursu NBP z datą tabeli.
  2. `Data Quality Score` (`8/8 PASS` lub liczba porażek przy aktywnej awarii).
  3. `Active Incidents` z odsetkiem wywołań LLM odfiltrowanych przez Z-score oraz szybkim linkiem do kolejki Triage.
  4. `Numeric Grounding Rate` (`100.0%`, tolerancja `0.5%`).
- **Live Incident Simulator**: 4 przyciski awarii (`Timestamp Corruption`, `Payment Gateway Outage`, `Ingestion Volume Drop`, `Seller SLA Collapse`) + `Reset to Healthy Baseline`.
- **Wykres 60-dniowy (Recharts `ComposedChart`)**: powierzchnia GMV (lewa oś `R$`), linia On-Time Delivery % (prawa oś `70%–100%`), czerwone markery `ReferenceDot` dla dni anomalnych oraz niestandardowy tooltip z przeliczeniem PLN i Z-score.
- **Tabela `Seller Risk Watchlist`**: podgląd najbardziej ryzykownych sprzedawców z `mart_seller_risk` oraz korelacja Spearmana ρ.

### 3.2. `DataContractsTab.tsx` — *Data Contracts (SQL / dbt)*
- **4-warstwowy lineage**: `Raw Layer` → `Staging Layer` → `Intermediate Layer` (oba ziarna) → `Marts Layer`.
- **Pasek Idempotent UPSERT Loader**: przycisk `Run Idempotent Pipeline` odświeżający licznik uruchomień i pokazujący `Duplicates blocked: 0`.
- **Tabela 8 Data Contracts**: status `PASS`/`FAIL`, liczba błędnych wierszy oraz przycisk rozwijania (`aria-expanded`) prezentujący dokładne zapytanie SQL dla każdej reguły.

### 3.3. `TriageHitlTab.tsx` — *AI Triage & HITL Queue*
- **Kolejka incydentów** z segmentowanym filtrem severity (`All`, `CRITICAL`, `HIGH`, `MEDIUM`) oraz stanem pustym umożliwiającym natychmiastowe wstrzyknięcie awarii testowej.
- **Panel Grounded AI Triage**: podgląd zweryfikowanego `sqlMetricsSnapshot`, przycisk `Run Grounded AI Triage`, podsumowanie przyczyny źródłowej, rekomendowana akcja i gotowy alert Slack/Email z przyciskiem `Copy`.
- **Panel `Numeric Grounding Check`**: tabela audytu każdej liczby z odpowiedzi AI (`AI Token`, `Matched SQL Metric`, `SQL Value`, `VERIFIED` / `REJECTED`).
- **Bramka HITL i Audit Log**: opcjonalne pole notatki operatora, przyciski `Approve & Dispatch` i `Mark False Positive` oraz tabela `HITL Decision Audit Log`.

### 3.4. `EvalsTab.tsx` — *LLM Evals & Observability*
- **Pasek akcji**: `Run 25-Case Eval Suite` oraz eksport raportu do pliku (`Export Markdown` / `Export JSON` z użyciem bezpiecznego `Blob` + `URL.createObjectURL`).
- **4 kafelki KPI**: `Classification Accuracy`, `Numeric Hallucination Rate`, `p95 Triage Latency`, `Est. Cost / 1,000 Alerts` + oszczędność z bramki Z-score.
- **Podział per kategoria (5 × 5)** i pełna 25-wierszowa macierz `Expected vs Predicted`, status Grounding, liczba zweryfikowanych liczb oraz latencja.

### 3.5. `ArchitectureTab.tsx` — *Architecture & Trade-offs*
- 6-etapowy diagram przepływu danych, 3 szczegółowe decyzje architektoniczne (Statystyka przed LLM, Numeric Grounding Verifier, DuckDB + dbt zamiast Sparka) oraz tabela zachowanych metryk bazowych Olist (`R$15.42M`, `3,095 sellers`, `ρ = -0.45`, korekta VaR `R$177K -> R$163K`).
