# Olist OpsGuard AI — Autonomous Data Quality, Seller Risk & Grounded AI Triage

[![CI](https://github.com/Bury20-80/marketplace-risk-analytics/actions/workflows/ci.yml/badge.svg)](https://github.com/Bury20-80/marketplace-risk-analytics/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-Open%20App-2563EB?style=flat-square)](https://ais-pre-v646ktachpyeco6n6f5w4t-1009739786930.europe-west2.run.app)
[![60s Video Walkthrough](https://img.shields.io/badge/60s%20Video%20Walkthrough-Watch%20Loom-16A34A?style=flat-square)](https://www.loom.com/share/YOUR_LOOM_VIDEO_ID_HERE)

**Stack:** TypeScript · React 19 · Express · DuckDB · dbt-duckdb · PostgreSQL · Python · SciPy · Gemini Structured Outputs (`@google/genai`) · Docker · GitHub Actions

Olist OpsGuard AI upgrades the **Olist Marketplace Risk Analytics** SQL/Power BI warehouse into a production-ready **Data Reliability & Grounded AI Triage** platform. It combines dual-grain dbt models, 8 hard SQL Data Contracts, a live NBP BRL/PLN FX feed, rolling 14-day Z-score anomaly gating, a deterministic **Numeric Grounding Verifier (0.0% hallucinations)**, Human-in-the-Loop (HITL) approval auditing, and a 25-case CI evaluation suite.

---

## System Architecture

```mermaid
flowchart LR
    A[Olist Orders Stream + Live NBP BRL/PLN API] --> B[Idempotent UPSERT Ingestion<br/>0 Duplicates by order_id]
    B --> C[dbt-duckdb Models & 8 SQL Data Contracts<br/>int_order_facts & int_seller_order_facts]
    C --> D[Rolling 14d Z-Score < -2.5 & IQR Gate<br/>Filters 97.5% of Routine Noise]
    D --> E[Grounded AI Triage<br/>Gemini Structured Outputs + Numeric Verifier]
    E -->|1 Auto-Retry / Verified Fallback| F[HITL Approval Dashboard & Audit Log<br/>+ 25-Case CI Eval Suite]
```

---

## LLM Evaluation & Observability Results (`npm run evals`)

Latest automated run across the **25-case Golden Evaluation Dataset** (5 Olist incident classes × 5 cases, including 5 seasonal false positives that must be rejected):

| Production Metric | Latest Result | CI Gate Target | Status |
|---|---:|---:|:---:|
| **Classification Accuracy** | **100.0%** (25 / 25) | >= 92.0% (CI >= 90%) | PASS |
| **Numeric Hallucination Rate** | **0.0%** | **0.0%** (Hard Block) | PASS |
| **Grounding Audit Pass Rate** | **100.0%** (25 / 25) | 100.0% | PASS |
| **p95 Triage Latency** | **1.0 ms** *(deterministic)* / **< 1.8 s** *(live Gemini)* | < 2,500 ms | PASS |
| **Est. Cost / 1,000 Alerts** | **$0.42** | < $1.00 | PASS |
| **LLM Calls Saved via Z-Score Gate** | **97.5%** (480 checks → 12 escalated) | > 90.0% | PASS |

> **Evaluation Mode Transparency (CI Deterministic vs. Live LLM):**  
> By default, GitHub Actions CI (`npm run evals`) runs in **deterministic verified mode** (no external API key required, zero network flakiness, `~1.0 ms` p95 latency) to regression-test incident classification rules, false-positive suppression, and the `verifyNumericGrounding()` contract on every push. To benchmark live Gemini Structured Outputs end-to-end (including the 1-retry grounding self-correction loop and verified fallback), run `EVAL_LIVE_LLM=true GEMINI_API_KEY=<key> npm run evals` (typical live p95 latency `< 1.8 s`, estimated spend `$0.42 / 1,000 alerts`).

---

## Original Olist Marketplace Risk Analytics Benchmarks

All original SQL models (`sql/`), Python correlation scripts (`scripts/seller_correlation.py`), and Power BI visuals (`visuals/`) are preserved intact. The platform builds directly on these audited baseline findings (99,441 orders · Sep 2016 – Oct 2018):

| Metric | Verified Olist Result |
|---|---:|
| Delivered-order GMV (reconciled across all 4 grains) | **R$15.42M** (R$15,418,394.83) |
| Seller population | **3,095** |
| HIGH-risk sellers | **14** |
| HIGH-risk seller GMV exposure | **R$169.29K (1.10% of delivered GMV)** |
| MEDIUM-risk seller GMV exposure | **R$3.11M (20.15% of delivered GMV)** |
| On-time delivery rate (single-seller eligible orders) | **93.15%** |
| Spearman correlation: late-delivery rate vs review score | **ρ = -0.45** *(p < 0.001, n = 1,214 sellers)* |
| Value at Risk (VaR) timestamp bug correction (`delivered_at < created_at`) | **R$177K → R$163K** *(1,292 corrupted deliveries caught)* |
| Pareto revenue concentration (80% of delivered GMV) | **551 / 3,095 sellers (17.8%)** |
| Highest HIGH-risk product category | **`auto` (6.84% HIGH-risk GMV share)** |

### Preserved Power BI Dashboards

<details>
<summary>View original Power BI visual reports (Platform Health, Pareto Concentration, Seller Risk Deep Dive)</summary>

- **Page 1 — Platform Health Overview**  
  ![Platform Health Overview](visuals/platform_health_overview.png)
- **Page 2 — Seller Distribution & Pareto Analysis**  
  ![Seller Distribution and Pareto Analysis](visuals/seller_distribution_pareto_analysis.png)
- **Page 3 — Seller Risk Deep Dive**  
  ![Seller Risk Deep Dive](visuals/seller_risk_deep_dive.png)

</details>

---

## Engineering Trade-offs

1. **Deterministic Statistics Before LLM Invocation**  
   Running rolling 14-day Z-score (`< -2.5`), IQR outlier bounds, SLA thresholds, and 8 SQL Data Contracts *before* calling Gemini eliminates **97.5%** of redundant LLM calls (480 checks → 12 escalated anomalies), preventing alert fatigue on normal weekend dips and holding triage spend near **$0.42 per 1,000 alerts**.

2. **Hard Numeric Grounding Verifier (Zero Hallucination Contract)**  
   Prompt instructions alone cannot prevent LLMs from conflating financial figures (e.g., R$177K reported VaR vs R$163K corrected VaR). `verifyNumericGrounding()` parses every currency amount (`R$`, `PLN`), percentage, and count from the AI response and audits each value against the SQL mart snapshot within a **0.5% tolerance**. Any mismatch triggers 1 automatic self-correction retry and falls back to a verified deterministic template on a second failure—guaranteeing **0.0% ungrounded numbers** reach on-call channels.

3. **DuckDB + dbt Instead of Apache Spark**  
   At Olist scale (99K–10M orders), Spark introduces JVM startup overhead, cluster maintenance, and slow CI feedback loops with zero throughput benefit. `dbt-duckdb` executes the full staging → intermediate (order & seller-order grains) → mart DAG and all SQL data contracts in seconds locally and in GitHub Actions with zero external database provisioning.

---

## Quick Start

### 1-Command Production Launch (Docker Compose)

```bash
docker compose up --build
```

Starts the DuckDB + dbt sample pipeline and launches the OpsGuard AI dashboard at **`http://localhost:3000`** (optional: export `GEMINI_API_KEY` for live Gemini Structured Outputs; deterministic verified fallback runs automatically if omitted).

### Local Development, Tests & CI Evals

```bash
# 1. Install dependencies & run TypeScript unit tests + 25-case LLM eval suite
npm ci
npm test
npm run evals

# 2. Run the local web app (Express API + React dashboard on port 3000)
npm run dev

# 3. Run Python Ruff lint, Pytest suite, DuckDB load & dbt-duckdb build
pip install -r requirements.txt
ruff check scripts/ tests/
pytest -v tests/
python scripts/run_pipeline.py
dbt build --profiles-dir dbt_project --project-dir dbt_project
```

---

## Repository Layout

```text
marketplace-risk-analytics/
├── .github/workflows/ci.yml        # 3 parallel CI jobs (web-and-evals, python-and-dbt, docker-build)
├── Dockerfile                      # Multi-stage build (builder, runtime, pipeline)
├── docker-compose.yml              # 1-command local/production stack
├── server.ts                       # Express API (/api/fx/brl-pln, /api/triage, /api/audit-log, /api/evals/run)
├── src/
│   ├── engine/                     # Olist generator, 8 Data Contracts, Z-score detector, Numeric Verifier, Evals
│   └── components/                 # 5-tab Datadog/Linear-style engineering UI
├── dbt_project/                    # Runnable dbt-duckdb project (staging, intermediate, marts, singular tests)
├── data/sample_olist/              # Deterministic 1,620-order CI CSV sample (+ 15 intentional timestamp anomalies)
├── scripts/
│   ├── seller_correlation.py       # Preserved original SciPy Spearman script
│   ├── generate_sample_olist.py    # Deterministic CI sample CSV generator
│   └── run_pipeline.py             # Idempotent DuckDB loader + dbt build + JSON metrics exporter
├── tests/test_olist_pipeline.py    # 12 automated Python pipeline & data-contract tests
├── sql/                            # Preserved original PostgreSQL warehouse SQL
├── visuals/                        # Preserved original Power BI screenshots
└── docs/                           # Full technical documentation suite
```

---

## Technical Documentation

Full code-level engineering documentation lives in [`docs/`](docs/README.md):

- [Architecture, Data Grains & Trade-offs](docs/ARCHITECTURE.md)
- [TypeScript Engine Reference (`src/engine/`)](docs/ENGINE_REFERENCE.md)
- [REST API Reference (`server.ts`)](docs/API_REFERENCE.md)
- [Frontend UI Guide (`src/components/`)](docs/FRONTEND_GUIDE.md)
- [dbt-duckdb Project, Python Pipeline & Tests](docs/DBT_AND_PIPELINE.md)
- [Docker, GitHub Actions CI/CD & Operations Runbook](docs/DEPLOYMENT_AND_CI.md)

---

*Olist Brazilian E-Commerce Public Dataset · Kaggle · CC BY-NC-SA 4.0*
