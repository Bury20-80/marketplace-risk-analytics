# Dokumentacja Projektu `dbt_project/`, Pipeline'u Python i Testów

Warstwa analityczna w Pythonie i `dbt-duckdb` przenosi oryginalne modele SQL z `sql/` (który pozostaje nietknięty) do w pełni uruchamialnego projektu dbt, który działa lokalnie i w GitHub Actions bez stawiania zewnętrznej bazy PostgreSQL.

---

## 1. Próbka danych CI (`data/sample_olist/` i `scripts/generate_sample_olist.py`)

Pliki źródłowe Kaggle (`data/raw/*.csv`) są wykluczone z gita przez `.gitignore`. Zamiast nich repozytorium zawiera deterministyczną, lekką próbkę 8 plików CSV w `data/sample_olist/` (wygenerowaną z ziarnem `seed = 99441`):

| Plik CSV | Liczba wierszy | Rola w schemacie Olist |
|---|---:|---|
| `olist_orders_dataset.csv` | 1,620 | 60 dni × 27 zamówień/dzień; zawiera **15 celowo wstrzykniętych błędnych timestampów** (`delivered_at < created_at`) |
| `olist_order_items_dataset.csv` | 1,695 | Zawiera ~5% zamówień wielosprzedawcowych do testowania uzgodnienia GMV między ziarnami |
| `olist_order_payments_dataset.csv` | 1,620 | Uzgodnione płatności dla testu `assert_payment_matches_gmv` |
| `olist_order_reviews_dataset.csv` | 1,593 | Oceny powiązane statystycznie z opóźnieniami dostaw (ujemna korelacja Spearmana) |
| `olist_customers_dataset.csv` | 1,620 | Klienci z 2-znakowymi kodami stanów Brazylii |
| `olist_sellers_dataset.csv` | 45 | 4 profile ryzyka (HIGH, MEDIUM, LOW, WATCH) |
| `olist_products_dataset.csv` | 120 | Produkty z portugalskimi nazwami kategorii |
| `product_category_name_translation.csv` | 10 | Tłumaczenia kategorii PT → EN (w tym `automotivo` → `auto`) |

---

## 2. Architektura modeli `dbt_project/`

Konfiguracja (`dbt_project.yml` + `profiles.yml`):
- Adapter: `dbt-duckdb`, plik bazy: `../data/olist_opsguard.duckdb`.
- Materializacje: `staging` jako `view`, `intermediate` i `marts` jako `table`.

### Graf zależności (DAG)

```text
raw_olist sources (8 tabel DuckDB)
 ├── stg_orders (kwarantanna delivered_at < created_at -> NULL + is_timestamp_quarantined)
 ├── stg_order_items (item_gmv = price + freight_value)
 ├── stg_order_payments (1 wiersz / order_id)
 ├── stg_products (tłumaczenie kategorii PT -> EN + fallback 'Unknown')
 └── stg_reviews (średnia ocena 1 wiersz / order_id)
       │
       ├── int_order_facts              [1 wiersz = order_id]
       └── int_seller_order_facts       [1 wiersz = order_id × seller_id]
             └── int_seller_metrics     [metryki jakości wyłącznie z 1-seller orders]
                   ├── mart_seller_risk            (WATCH -> HIGH -> MEDIUM -> LOW)
                   ├── mart_revenue_concentration  (krzywa Pareto z deterministycznym ROW_NUMBER)
                   ├── mart_category_risk          (ekspozycja kategorii z ziarna order_items)
                   └── mart_seller_correlation     (input >= 10 zamówień jakościowych pod SciPy)
```

---

## 3. Testy jakości danych w `dbt_project/`

### 3.1. Testy generyczne (`dbt_project/models/schema.yml`)
- `not_null` i `unique` dla `order_id` (`stg_orders`, `int_order_facts`) oraz `seller_id` (`mart_seller_risk`, `mart_revenue_concentration`).
- `relationships` (integralność referencyjna): `stg_order_items.order_id -> stg_orders.order_id`, `stg_order_items.seller_id -> raw_sellers.seller_id`, `int_seller_order_facts.seller_id -> raw_sellers.seller_id`.
- `accepted_values` dla `mart_seller_risk.risk_tier` (`['HIGH', 'MEDIUM', 'LOW', 'WATCH']`).

### 3.2. Testy singularne (`dbt_project/tests/`)
| Plik testu | Poziom | Co weryfikuje |
|---|---|---|
| `assert_delivered_after_created.sql` | `error` | Gwarantuje 0 wierszy `delivered_at < created_at` w oczyszczonym `stg_orders`. |
| `assert_raw_timestamp_anomalies_detected.sql` | `warn` | Wykrywa i raportuje 15 wstrzykniętych anomalii timestampów w surowej tabeli `raw_orders` bez blokowania CI. |
| `assert_payment_matches_gmv.sql` | `error` | Weryfikuje `|payment_value - order_gmv| <= 0.05` w `int_order_facts`. |
| `assert_no_volume_drop.sql` | `error` | Wykrywa spadek dziennej liczby zamówień `>= 30%` poniżej kroczącej średniej 14-dniowej. |
| `assert_positive_item_gmv.sql` | `error` | Blokuje ujemne i zerowe wartości `item_gmv` w `stg_order_items`. |
| `assert_gmv_grain_reconciliation.sql` | `error` | Potwierdza zgodność sumy dostarczonego GMV między `int_order_facts` a `int_seller_order_facts` (`<= R$0.05`). |

---

## 4. Pipeline `scripts/run_pipeline.py`

Skrypt realizuje 3 kroki:
1. **`load_sample_to_duckdb()`**: idempotentnie ładuje wszystkie 8 plików CSV z `data/sample_olist/` do DuckDB z deduplikacją po kluczach głównych (`ROW_NUMBER() OVER (PARTITION BY <pk>) = 1`), dzięki czemu powtórne uruchomienie daje dokładnie taką samą liczbę wierszy.
2. **`run_dbt_build()`**: wywołuje `dbt build --profiles-dir dbt_project --project-dir dbt_project` (gdy CLI `dbt` jest dostępne).
3. **`compute_sample_metrics()` + `export_metrics_json()`**: przelicza i eksportuje metryki (w tym `delivered_order_gmv_brl`, `delivered_seller_order_gmv_brl`, `corrupted_raw_timestamps`, `spearman_rho`, `payment_mismatches`) do `data/pipeline_metrics.json`.

---

## 5. Zestaw 12 testów Python (`tests/test_olist_pipeline.py`)

Kompatybilny zarówno z `pytest -v tests/`, jak i ze standardowym `python3 -m unittest discover -s tests -v`:
1. `test_01_sample_olist_files_exist` — obecność wszystkich 8 plików CSV próbki.
2. `test_02_orders_schema_contract_columns` — kontrakt kolumn i wolumen `>= 1,500` zamówień.
3. `test_03_idempotent_upsert_zero_duplicates` — powtórny UPSERT nie dodaje duplikatów (`inserted == 0`, `duplicates_blocked == 0`).
4. `test_04_intentional_raw_timestamp_anomalies_present_for_dbt_detection` — weryfikacja dokładnie 15 uszkodzonych timestampów w źródle.
5. `test_05_dual_grain_gmv_reconciliation` — pełna zgodność GMV między ziarnem order i seller-order.
6. `test_06_positive_item_gmv_contract` — każda pozycja zamówienia ma `price + freight > 0`.
7. `test_07_seller_referential_integrity` — 100% `seller_id` w pozycjach istnieje w tabeli `sellers`.
8. `test_08_payment_matches_order_total_contract` — 0 rozbieżności płatności vs GMV.
9. `test_09_spearman_correlation_is_negative` — ujemna korelacja opóźnień z ocenami (`ρ < -0.35`).
10. `test_10_spearman_helper_exact_monotonic_value` — dokładność funkcji `compute_spearman_rho`.
11. `test_11_dbt_project_models_and_tests_present` — kompletność plików projektu `dbt_project/`.
12. `test_12_export_metrics_json_and_optional_duckdb_idempotency` — poprawność eksportu JSON i idempotentności powtórnego ładowania DuckDB.

---

## 6. Zachowane katalogi bazowe (nietknięte)

- `sql/` — oryginalne skrypty PostgreSQL (`setup/`, `staging/`, `intermediate/`, `marts/`, `validation/`).
- `scripts/seller_correlation.py` — oryginalny skrypt SciPy obliczający `spearman_rho = -0.454332` (`p = 7.15e-63`, `n = 1,214`).
- `visuals/` — oryginalne 3 zrzuty raportu Power BI.
