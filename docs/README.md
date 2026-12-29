# Olist OpsGuard AI — Dokumentacja Techniczna Kodu

Kompletna dokumentacja inżynierska platformy **Olist OpsGuard AI — Autonomous Data Quality, Seller Risk & Grounded AI Triage**.

## Spis dokumentacji

| Dokument | Zakres | Dla kogo |
|---|---|---|
| **[ARCHITECTURE.md](./ARCHITECTURE.md)** | Architektura systemu, diagramy przepływu, ziarnistości Olist (`int_order_facts` vs `int_seller_order_facts`), decyzje architektoniczne i granice bezpieczeństwa | Tech Lead, Architect, Head of Data |
| **[ENGINE_REFERENCE.md](./ENGINE_REFERENCE.md)** | Pełna specyfikacja silnika TypeScript (`src/engine/*`): generator Olist, 8 Data Contracts, detektor Z-score/IQR, Numeric Grounding Verifier, Gemini Triage, 25-przypadkowe Evals i testy `node:test` | Data Engineer, AI Engineer, Backend Dev |
| **[API_REFERENCE.md](./API_REFERENCE.md)** | Kontrakty REST API (`server.ts`): wszystkie 8 endpointów, schematy JSON request/response, kody błędów, cache NBP API i walidacja wejścia | Backend Dev, Frontend Dev, QA |
| **[FRONTEND_GUIDE.md](./FRONTEND_GUIDE.md)** | Architektura aplikacji React 19 + Tailwind v4 (`src/App.tsx`, `src/components/*`), przepływ stanu, 5 zakładek, wykresy Recharts i zasady UX/dostępności | Frontend Dev, Product Engineer |
| **[DBT_AND_PIPELINE.md](./DBT_AND_PIPELINE.md)** | Projekt `dbt_project/` (`dbt-duckdb`), modele staging/intermediate/marts, testy generyczne i singularne, generator próbek `data/sample_olist/`, `scripts/run_pipeline.py` oraz 12 testów Python | Analytics Engineer, Data Engineer |
| **[DEPLOYMENT_AND_CI.md](./DEPLOYMENT_AND_CI.md)** | Multi-stage `Dockerfile`, `docker-compose.yml`, 3 równoległe joby GitHub Actions CI, zmienne środowiskowe oraz runbook operacyjny | DevOps, SRE, Maintainer |

---

## Mapa repozytorium

```text
marketplace-risk-analytics/
├── docs/                           # Dokumentacja techniczna (ten katalog)
│   ├── README.md                   # Indeks dokumentacji
│   ├── ARCHITECTURE.md             # Architektura, ziarnistości i trade-offs
│   ├── ENGINE_REFERENCE.md         # Dokumentacja modułów src/engine/
│   ├── API_REFERENCE.md            # Kontrakty REST API (server.ts)
│   ├── FRONTEND_GUIDE.md           # Komponenty React i przepływ stanu UI
│   ├── DBT_AND_PIPELINE.md         # Projekt dbt-duckdb, DuckDB loader i testy Python
│   └── DEPLOYMENT_AND_CI.md        # Docker, GitHub Actions CI/CD i operacje
├── server.ts                       # Serwer Express (API + Vite middleware / static dist)
├── src/
│   ├── main.tsx                    # Punkt wejścia React
│   ├── App.tsx                     # Główna powłoka 5-zakładkowej aplikacji
│   ├── index.css                   # Konfiguracja Tailwind CSS v4 i typografii
│   ├── types/api.ts                # Współdzielone typy TypeScript klient ↔ serwer
│   ├── engine/                     # Rdzeń logiki biznesowej, AI i ewaluacji
│   │   ├── olistDataset.ts         # Deterministyczny generator 60-dniowy + 4 awarie
│   │   ├── dataContracts.ts        # Idempotentny UPSERT loader + 8 testów SQL
│   │   ├── anomalyDetector.ts      # Rolling 14d Z-score, IQR, progi SLA -> Incident
│   │   ├── numericGrounding.ts     # Weryfikator halucynacji liczbowych (0.5% tol.)
│   │   ├── triageEngine.ts         # Gemini Interactions API + retry + fallback
│   │   ├── goldenEvalDataset.ts    # 25 przypadków testowych (5 kategorii × 5)
│   │   ├── evalRunner.ts           # Silnik metryk ewaluacji i eksport MD/JSON
│   │   ├── evalCli.ts              # Skrypt CLI dla `npm run evals` i CI
│   │   ├── auditStore.ts           # Trwały zapis decyzji HITL (JSON + path guard)
│   │   └── opsguard.test.ts        # 13 testów jednostkowych (`node:test`)
│   └── components/                 # 5 widoków inżynierskich UI
│       ├── OverviewTab.tsx         # KPI, Live NBP FX, wykres 60d, symulator awarii
│       ├── DataContractsTab.tsx    # Lineage 4-warstwowy, UPSERT loader, 8 reguł SQL
│       ├── TriageHitlTab.tsx       # Kolejka incydentów, AI Triage, Grounding Check, HITL
│       ├── EvalsTab.tsx            # 25-case live runner, macierz wyników, eksport
│       └── ArchitectureTab.tsx     # Diagram przepływu, 3 trade-offs, benchmarki Olist
├── dbt_project/                    # Uruchamialny projekt dbt-duckdb
│   ├── dbt_project.yml             # Konfiguracja materializacji (view/table)
│   ├── profiles.yml                # Profil DuckDB (../data/olist_opsguard.duckdb)
│   ├── models/                     # staging/, intermediate/, marts/, schema.yml
│   └── tests/                      # 6 testów singularnych SQL
├── data/
│   ├── sample_olist/               # 8 lekkich plików CSV (~1,620 zamówień) pod CI
│   └── py/                         # Oryginalne wyjścia SciPy (nietknięte)
├── scripts/
│   ├── seller_correlation.py       # Oryginalny skrypt SciPy (nietknięty)
│   ├── generate_sample_olist.py    # Deterministyczny generator próbek CSV
│   └── run_pipeline.py             # Idempotentny loader DuckDB + dbt build + JSON
├── tests/
│   └── test_olist_pipeline.py      # 12 testów Python (pytest / unittest)
├── sql/                            # Oryginalny model PostgreSQL (nietknięty)
├── visuals/                        # Oryginalne zrzuty Power BI (nietknięte)
├── Dockerfile                      # Multi-stage: builder, runtime, pipeline
├── docker-compose.yml              # 1-komendowe uruchomienie pipeline + web
└── .github/workflows/ci.yml        # 3 równoległe joby CI
```

---

## Szybkie komendy deweloperskie

```bash
# TypeScript — lint, build, testy jednostkowe i 25-case LLM evals
npm run lint
npm run build
npm test
npm run evals

# Serwer deweloperski (Express + Vite SPA na porcie 3000)
npm run dev

# Python & dbt-duckdb
python3 scripts/generate_sample_olist.py
python3 scripts/run_pipeline.py
python3 -m unittest discover -s tests -v
# W środowisku z zainstalowanymi zależnościami z requirements.txt:
ruff check scripts/ tests/
pytest -v tests/
dbt build --profiles-dir dbt_project --project-dir dbt_project
```
