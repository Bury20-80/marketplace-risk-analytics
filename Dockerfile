# =============================================================================
# Stage 1: Build Frontend SPA (React + Vite + Tailwind CSS)
# =============================================================================
FROM node:22-slim AS builder

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json vite.config.ts index.html metadata.json ./
COPY src ./src
COPY server.ts ./

RUN npm run build

# =============================================================================
# Stage 2: Production Web Runtime (Express API + Static Dist + TS Engine)
# =============================================================================
FROM node:22-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm install --no-save tsx

COPY --from=builder /app/dist ./dist
COPY server.ts ./
COPY src/engine ./src/engine
COPY data/sample_olist ./data/sample_olist

RUN mkdir -p /app/data && chown -R node:node /app
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["npx", "tsx", "server.ts"]

# =============================================================================
# Stage 3: Analytics Pipeline Runtime (Python + DuckDB + dbt-duckdb)
# =============================================================================
FROM python:3.11-slim AS pipeline

WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY scripts ./scripts
COPY dbt_project ./dbt_project
COPY data/sample_olist ./data/sample_olist

CMD ["python", "scripts/run_pipeline.py"]
