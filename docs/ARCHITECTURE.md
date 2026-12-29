# Architektura Systemu i Decyzje Inżynierskie

## 1. Przegląd wysokopoziomowy

**Olist OpsGuard AI** rozdziela deterministyczną inżynierię danych od warstwy wnioskowania AI. Model LLM nigdy nie otrzymuje surowych tabel ani nie decyduje samodzielnie o tym, czy doszło do incydentu — uruchamiany jest dopiero wtedy, gdy **8 twardych kontraktów SQL** lub **statystyczna bramka Z-score / IQR / SLA** wykryje zweryfikowaną anomalię.

```mermaid
flowchart TB
    subgraph Ingestion["1. Warstwa Źródłowa i Ingestia"]
        SRC1[Olist Stream / CSV<br/>99,441 baseline / 60-day stream]
        SRC2[NBP Public API<br/>Table A BRL/PLN]
        UPSERT[Idempotent UPSERT Loader<br/>Klucz: order_id · 0 duplikatów]
        SRC1 --> UPSERT
    end

    subgraph Transform["2. Transformacja i Data Contracts (SQL / dbt-duckdb)"]
        STG[Staging Views<br/>stg_orders + kwarantanna timestampów<br/>stg_order_items · stg_order_payments<br/>stg_products · stg_reviews]
        INT1[int_order_facts<br/>Ziarnistość: 1 wiersz = order_id]
        INT2[int_seller_order_facts<br/>Ziarnistość: order_id × seller_id]
        MARTS[Marts<br/>mart_seller_risk · mart_category_risk<br/>mart_revenue_concentration · mart_seller_correlation]
        DC[8 Hard Data Contracts<br/>PASS / FAIL + SQL preview]
        UPSERT --> STG --> INT1 & INT2 --> MARTS
        STG & INT1 & INT2 & MARTS --> DC
    end

    subgraph Detection["3. Detekcja Statystyczna (Bramka przed LLM)"]
        ZSCORE[Rolling 14-day Z-Score < -2.5<br/>+ IQR Outlier + Progi SLA]
        INC[Structured Incident<br/>sqlMetricsSnapshot]
        DC -->|Każdy FAIL| INC
        MARTS --> ZSCORE --> INC
    end

    subgraph GroundedAI["4. Grounded AI Triage & Zero-Hallucination Guard"]
        LLM[Gemini Structured Outputs<br/>@google/genai · gemini-helium]
        VER[verifyNumericGrounding<br/>Tolerancja 0.5% vs SQL]
        RETRY[1 Auto-Retry z listą błędnych liczb]
        FALLBACK[Verified Deterministic Template<br/>Gwarancja 0.0% halucynacji]
        INC --> LLM --> VER
        VER -->|FAIL #1| RETRY --> VER
        VER -->|FAIL #2 / brak klucza| FALLBACK
    end

    subgraph Ops["5. HITL & Obserwowalność"]
        UI[5-zakładkowy Dashboard React<br/>+ Live NBP FX]
        AUDIT[HITL Audit Log<br/>APPROVE_DISPATCH / MARK_FALSE_POSITIVE]
        EVALS[25-Case Golden Eval Suite<br/>CI Gate: 0.0% halucynacji, >= 90% acc]
        VER -->|PASS| UI
        FALLBACK --> UI
        SRC2 --> UI
        UI --> AUDIT
        GroundedAI --> EVALS
    end
```

---

## 2. Architektura wieloziarnista Olist (Zero Fan-Out)

Najczęstszy błąd analityczny w danych marketplace polega na łączeniu zamówień (`orders`) z pozycjami (`order_items`) w jednej płaskiej tabeli, co prowadzi do **fan-outu** i podwójnego liczenia GMV przy zamówieniach wielosprzedawcowych.

Projekt zachowuje dokładnie 3 rozdzielone ziarnistości:

1. **Order Grain (`int_order_facts`)** — `1 wiersz = 1 order_id`
   - Służy do metryk platformowych: dzienny GMV, wolumen zamówień, opóźnienia platformowe, zgodność płatności (`payment_value` vs `order_gmv`).
2. **Seller-Order Grain (`int_seller_order_facts`)** — `1 wiersz = (order_id × seller_id)`
   - Przypisuje sprzedawcy wyłącznie GMV jego własnych pozycji (`SUM(price + freight_value)`). Dzięki temu suma GMV w `int_seller_order_facts` uzgadnia się do grosza z `int_order_facts` (`R$15,418,394.83` w bazowym Olist oraz `R$295,400.64` w próbce CI).
   - Ponieważ Olist rejestruje jedną datę dostawy i jedną ocenę na całe zamówienie, metryki jakościowe (`late_delivery_rate`, `avg_review_score`) są obliczane **wyłącznie na zamówieniach jednosprzedawcowych** (`is_single_seller_order = true`).
3. **Order-Item Grain (`mart_category_risk`)** — `1 wiersz = (category_en × risk_tier)` agregowany z pojedynczych pozycji `stg_order_items`
   - Zapobiega arbitralnemu przypisywaniu całego koszyka do jednej kategorii produktu.

---

## 3. Wzorzec kwarantanny błędnych timestampów

W rzeczywistym zbiorze Olist (oraz w scenariuszu `TIMESTAMP_CORRUPTION` i próbce `data/sample_olist/`) występują dostawy z `order_delivered_customer_date < order_purchase_timestamp`:
- W warstwie `raw_orders` test dbt `assert_raw_timestamp_anomalies_detected` (`severity: warn`) aktywnie raportuje liczbę anomalii (15 wierszy w próbce CI).
- W warstwie `stg_orders` niepoprawne daty dostawy są wyzerowywane (`NULL`) i oznaczane flagą `is_timestamp_quarantined = true`, dzięki czemu nie zaniżają wskaźnika opóźnień i nie przekłamują Value at Risk (korekta `R$177K -> R$163K`).
- Test `assert_delivered_after_created` (`severity: error`) gwarantuje, że **0 uszkodzonych wierszy** nie przejdzie do warstwy `stg_orders` i downstream martów.

---

## 4. Trzy kluczowe decyzje architektoniczne (Trade-offs)

### 4.1. Statystyka przed LLM (Z-Score & Data Contracts Gate)
- **Decyzja:** Zanim wywołamy Gemini, dane przechodzą przez 8 kontraktów SQL, 14-dniowy rolling Z-score (`< -2.5`), granice IQR (`Q1 - 1.5 * IQR`) oraz progi SLA.
- **Zysk:** Redukcja wywołań LLM o **97.5%** (z 480 codziennych sprawdzeń do ~12 realnych anomalii w oknie 60 dni), koszt ok. **$0.42 / 1,000 alertów** i eliminacja fałszywych alarmów w typowe weekendowe spadki.

### 4.2. Deterministyczny Numeric Grounding Verifier
- **Decyzja:** Każda odpowiedź tekstowa AI jest parsowana wyrażeniem regularnym w `verifyNumericGrounding()` i porównywana (z tolerancją zaokrąglenia **0.5%**) ze słownikiem `sqlMetricsSnapshot`.
- **Mechanizm bezpieczeństwa:** Pierwsze wykrycie nieuzasadnionej liczby wyzwala **1 automatyczny retry** z listą odrzuconych tokenów; drugie niepowodzenie (lub brak/limit `GEMINI_API_KEY`) przełącza wynik na zweryfikowany szablon deterministyczny. Gwarantuje to **0.0% halucynacji liczbowych** na wyjściu.

### 4.3. DuckDB + dbt zamiast Apache Spark
- **Decyzja:** Analityczne modele staging/intermediate/marts w `dbt_project/` działają na lokalnym `dbt-duckdb` z zachowaniem przenośnego SQL (zgodnego z `sql/` PostgreSQL).
- **Zysk:** Czas wykonania pełnego DAG-u i testów jakości w CI to sekundy bez kosztów klastra JVM, zewnętrznej bazy w GitHub Actions ani złożonej orkiestracji.

---

## 5. Granice bezpieczeństwa (Security Architecture)

- **Izolacja sekretów:** `GEMINI_API_KEY` jest czytany wyłącznie po stronie serwera (`server.ts` / `src/engine/triageEngine.ts`). Przeglądarka komunikuje się wyłącznie z endpointami `/api/*` i nigdy nie importuje `@google/genai`.
- **Ochrona przed SSRF:** `GET /api/fx/brl-pln` odpytuje wyłącznie stałą listę publicznych URL-i NBP z twardym timeoutem `AbortSignal.timeout(4000)` i walidacją kształtu JSON.
- **Walidacja wejścia i path confinement:** Endpointy `POST /api/triage` oraz `POST /api/incidents/:id/decision` walidują typy, format ID (`/^[A-Za-z0-9_-]{3,80}$/`), enum akcji oraz długość notatek. Zapis w `auditStore.ts` weryfikuje granicę katalogu (`resolvedPath.startsWith(DATA_DIR + path.sep)`).
- **Bezpieczny rendering:** Frontend używa wyłącznie bezpiecznych powiązań JSX (brak `dangerouslySetInnerHTML`).
