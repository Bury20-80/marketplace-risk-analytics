# Dokumentacja Wdrożenia, Dockera i CI/CD

## 1. Multi-stage `Dockerfile`

Plik `Dockerfile` definiuje 3 etapy zoptymalizowane pod minimalny rozmiar obrazu, bezpieczeństwo i pełną powtarzalność:

| Stage | Obraz bazowy | Przeznaczenie |
|---|---|---|
| `builder` | `node:22-slim` | Instaluje wszystkie zależności (`npm ci`) i buduje produkcyjny bundle React/Vite do `/app/dist`. |
| `runtime` | `node:22-slim` | Produkcja web + API: instaluje wyłącznie zależności produkcyjne (`npm ci --omit=dev`) + `tsx`, kopiuje `dist/`, `server.ts`, `src/engine/` i `data/sample_olist/`, przełącza się na użytkownika bez uprawnień root (`USER node`), wystawia port `3000` oraz definiuje `HEALTHCHECK` na `/api/health`. |
| `pipeline` | `python:3.11-slim` | Instaluje zależności z `requirements.txt` (`duckdb`, `dbt-core`, `dbt-duckdb`, `pandas`, `scipy`) i uruchamia `python scripts/run_pipeline.py`. |

Plik `.dockerignore` wyklucza z kontekstu budowania m.in. `node_modules`, `dist`, `.git`, `.env*`, surowe pliki Kaggle (`data/raw`), pliki robocze DuckDB oraz artefakty `dbt_project/target/`.

---

## 2. Orkiestracja `docker-compose.yml`

Jedna komenda uruchamia kompletny pipeline analityczny i aplikację webową:

```bash
docker compose up --build
```

Przebieg uruchamiania:
1. Usługa **`pipeline`** (`target: pipeline`) ładuje idempotentnie `data/sample_olist/*.csv` do DuckDB, uruchamia `dbt build` i eksportuje metryki do współdzielonego wolumenu `opsguard_data:/app/data`.
2. Usługa **`web`** (`target: runtime`) startuje po pomyślnym zakończeniu `pipeline` (`condition: service_completed_successfully`), nasłuchuje na `http://localhost:3000` i opcjonalnie przekazuje zmienną środowiskową `GEMINI_API_KEY` z hosta (bez wpisywania żadnych sekretów na sztywno).

---

## 3. GitHub Actions CI (`.github/workflows/ci.yml`)

Workflow uruchamia się automatycznie na każdy `push` i `pull_request` do gałęzi `main` w **3 równoległych jobach**:

### Job 1: `web-and-evals`
1. `npm ci`
2. `npm run lint` (`tsc --noEmit`)
3. `npm run build` (`vite build`)
4. `npm test` (`tsx --test src/engine/*.test.ts` — 13 testów jednostkowych)
5. `npm run evals -- --json > eval-report.json` + twarda asercja CI:
   - `numericHallucinationRatePct === 0`
   - `classificationAccuracyPct >= 90`

### Job 2: `python-and-dbt`
1. `pip install -r requirements.txt`
2. `ruff check scripts/ tests/`
3. `pytest -v tests/` (12 testów)
4. `python scripts/run_pipeline.py`
5. `dbt build --profiles-dir dbt_project --project-dir dbt_project`

### Job 3: `docker-build`
1. `docker build --target runtime -t olist-opsguard-ai:ci .`
2. `docker build --target pipeline -t olist-opsguard-pipeline:ci .`

---

## 4. Zmienne środowiskowe (`.env.example`)

| Zmienna | Wymagana? | Domyślna wartość | Opis |
|---|---|---|---|
| `GEMINI_API_KEY` | Opcjonalna | *(pusta)* | Klucz serwera dla Gemini Interactions API (`@google/genai`). Gdy nie jest ustawiony, silnik automatycznie korzysta ze zweryfikowanego szablonu deterministycznego (0.0% halucynacji). |
| `PORT` | Opcjonalna | `3000` | Port nasłuchiwania serwera Express. |
| `NODE_ENV` | Opcjonalna | `development` | Wartość `production` przełącza `server.ts` z `vite.middlewares` na serwowanie statycznego `dist/`. |
| `EVAL_LIVE_LLM` | Opcjonalna | `false` | Ustawienie `true` (wraz z `GEMINI_API_KEY`) uruchamia `npm run evals` przeciwko żywemu API Gemini zamiast trybu deterministycznego. |

---

## 5. Runbook operacyjny i diagnostyka

- **Brak połączenia z API NBP**: endpoint `GET /api/fx/brl-pln` po 4 sekundach zwraca bezpieczny kurs zapasowy (`source: "fallback"`) bez przerywania działania dashboardu.
- **Reset logu decyzji HITL**: wystarczy usunąć plik lokalny `data/hitl_audit_log.json` (ignorowany przez git).
- **Regeneracja próbek CSV dla dbt/CI**: uruchom `python3 scripts/generate_sample_olist.py` — wynik jest w 100% deterministyczny.
- **Weryfikacja przed pushem do `main`**:
  ```bash
  npm run lint && npm run build && npm test && npm run evals
  python3 -m unittest discover -s tests -v
  ```
