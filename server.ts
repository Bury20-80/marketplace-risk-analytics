// Olist OpsGuard AI — Express API Server + Vite Dev Middleware / Static Production Server
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import {
  generateOlistDataset,
  OLIST_HISTORICAL_BENCHMARK,
  type FailureScenarioId,
} from './src/engine/olistDataset';
import { IdempotentOrderLoader, runDataContracts } from './src/engine/dataContracts';
import { detectAnomaliesAndIncidents, type Incident } from './src/engine/anomalyDetector';
import { runGroundedTriage } from './src/engine/triageEngine';
import { runEvalSuite } from './src/engine/evalRunner';
import {
  appendAuditDecision,
  loadAuditLog,
  type HitlDecisionAction,
} from './src/engine/auditStore';

const PORT = Number(process.env.PORT ?? 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

const VALID_SCENARIOS = new Set<FailureScenarioId>([
  'BASELINE',
  'TIMESTAMP_CORRUPTION',
  'PAYMENT_GATEWAY_OUTAGE',
  'INGESTION_VOLUME_DROP',
  'SELLER_SLA_COLLAPSE',
]);

// =========================================================================
// Live NBP BRL/PLN FX Cache (15-minute TTL + safe fallback on timeout)
// =========================================================================
interface FxQuote {
  currencyPair: 'BRL/PLN';
  rate: number;
  effectiveDate: string;
  tableNo: string;
  source: 'nbp-live' | 'nbp-cache' | 'fallback';
  fetchedAt: string;
}

const FX_CACHE_TTL_MS = 15 * 60 * 1000;
let cachedFx: { quote: FxQuote; cachedAtMs: number } | null = null;

async function fetchLiveBrlPlnRate(): Promise<FxQuote> {
  const now = Date.now();
  if (cachedFx && now - cachedFx.cachedAtMs < FX_CACHE_TTL_MS) {
    return { ...cachedFx.quote, source: 'nbp-cache' };
  }

  // Primary NBP public JSON endpoint for single currency Table A BRL + table fallback
  const nbpEndpoints = [
    'https://api.nbp.pl/api/exchangerates/rates/A/BRL/?format=json',
    'https://api.nbp.pl/api/exchangerates/tables/A/?format=json',
  ] as const;

  for (const url of nbpEndpoints) {
    try {
      const response = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) continue;

      const payload: unknown = await response.json();

      // Shape 1: /rates/A/BRL/ -> { code: "BRL", rates: [{ no, effectiveDate, mid }] }
      if (
        payload &&
        typeof payload === 'object' &&
        'rates' in payload &&
        Array.isArray((payload as { rates?: unknown[] }).rates)
      ) {
        const first = (payload as { rates: Array<{ mid?: number; effectiveDate?: string; no?: string }> }).rates[0];
        if (first && typeof first.mid === 'number' && Number.isFinite(first.mid)) {
          const quote: FxQuote = {
            currencyPair: 'BRL/PLN',
            rate: Math.round(first.mid * 10000) / 10000,
            effectiveDate: first.effectiveDate ?? new Date().toISOString().slice(0, 10),
            tableNo: first.no ?? 'Table A',
            source: 'nbp-live',
            fetchedAt: new Date().toISOString(),
          };
          cachedFx = { quote, cachedAtMs: now };
          return quote;
        }
      }

      // Shape 2: /tables/A/ -> [{ no, effectiveDate, rates: [{ code: "BRL", mid }] }]
      if (Array.isArray(payload) && payload.length > 0) {
        const table = payload[0] as {
          no?: string;
          effectiveDate?: string;
          rates?: Array<{ code?: string; mid?: number }>;
        };
        const brl = table.rates?.find((r) => r.code === 'BRL');
        if (brl && typeof brl.mid === 'number' && Number.isFinite(brl.mid)) {
          const quote: FxQuote = {
            currencyPair: 'BRL/PLN',
            rate: Math.round(brl.mid * 10000) / 10000,
            effectiveDate: table.effectiveDate ?? new Date().toISOString().slice(0, 10),
            tableNo: table.no ?? 'Table A',
            source: 'nbp-live',
            fetchedAt: new Date().toISOString(),
          };
          cachedFx = { quote, cachedAtMs: now };
          return quote;
        }
      }
    } catch {
      // Try next endpoint or safe fallback
    }
  }

  // Deterministic safe fallback if NBP API is unreachable or timed out
  return {
    currencyPair: 'BRL/PLN',
    rate: 0.7142,
    effectiveDate: new Date().toISOString().slice(0, 10),
    tableNo: 'Fallback Table A',
    source: 'fallback',
    fetchedAt: new Date().toISOString(),
  };
}

// =========================================================================
// Idempotent Pipeline State
// =========================================================================
const idempotentLoader = new IdempotentOrderLoader();
// Prime initial baseline batch once
const baselineBoot = generateOlistDataset('BASELINE');
let lastPipelineRun = idempotentLoader.upsertBatch(baselineBoot.intOrderFacts);

function parseScenario(raw: unknown): FailureScenarioId {
  if (typeof raw === 'string' && VALID_SCENARIOS.has(raw as FailureScenarioId)) {
    return raw as FailureScenarioId;
  }
  return 'BASELINE';
}

function isValidIncidentPayload(body: unknown): body is Incident {
  if (!body || typeof body !== 'object') return false;
  const candidate = body as Record<string, unknown>;
  if (typeof candidate.id !== 'string' || candidate.id.trim().length === 0) return false;
  if (typeof candidate.title !== 'string') return false;
  if (typeof candidate.severity !== 'string') return false;
  if (typeof candidate.category !== 'string') return false;
  if (
    !candidate.sqlMetricsSnapshot ||
    typeof candidate.sqlMetricsSnapshot !== 'object' ||
    Array.isArray(candidate.sqlMetricsSnapshot)
  ) {
    return false;
  }
  return true;
}

export function createApp(): express.Express {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'olist-opsguard-ai',
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  // Live BRL/PLN FX rate from NBP Table A with cache & timeout fallback
  app.get('/api/fx/brl-pln', async (_req, res) => {
    const quote = await fetchLiveBrlPlnRate();
    res.json(quote);
  });

  // Unified platform snapshot for any scenario
  app.get('/api/state', (req, res) => {
    const scenario = parseScenario(req.query.scenario);
    const dataset = generateOlistDataset(scenario);
    const contracts = runDataContracts(dataset);
    const detection = detectAnomaliesAndIncidents(dataset, contracts);

    res.json({
      scenario,
      generatedAt: dataset.generatedAt,
      latestIngestionTimestamp: dataset.latestIngestionTimestamp,
      freshnessHours: dataset.freshnessHours,
      summary: dataset.summary,
      benchmark: OLIST_HISTORICAL_BENCHMARK,
      dailySeries: detection.annotatedSeries,
      contracts,
      incidents: detection.incidents,
      detectionStats: detection.stats,
      pipelineStatus: lastPipelineRun,
      topRiskSellers: [...dataset.sellerMetrics]
        .sort((a, b) => {
          const rank = { HIGH: 1, MEDIUM: 2, WATCH: 3, LOW: 4 };
          if (rank[a.riskTier] !== rank[b.riskTier]) return rank[a.riskTier] - rank[b.riskTier];
          return b.sellerGmv - a.sellerGmv;
        })
        .slice(0, 16),
    });
  });

  // Trigger idempotent UPSERT pipeline run
  app.post('/api/pipeline/run', (req, res) => {
    const scenario = parseScenario(req.body?.scenario);
    const dataset = generateOlistDataset(scenario);
    lastPipelineRun = idempotentLoader.upsertBatch(dataset.intOrderFacts);
    res.json(lastPipelineRun);
  });

  // Grounded AI Triage endpoint (Gemini Structured Outputs + 1-retry + verified deterministic fallback)
  app.post('/api/triage', async (req, res) => {
    const incidentInput = req.body?.incident ?? req.body;
    if (!isValidIncidentPayload(incidentInput)) {
      res.status(400).json({
        error: 'Invalid Incident payload. Required: id, title, severity, category, sqlMetricsSnapshot.',
      });
      return;
    }

    const useLiveLlm = Boolean(process.env.GEMINI_API_KEY) && req.body?.mode !== 'deterministic';
    const result = await runGroundedTriage(incidentInput, { useLiveLlm });
    res.json(result);
  });

  // Persist Human-in-the-Loop (HITL) decision
  app.post('/api/incidents/:id/decision', (req, res) => {
    const incidentId = String(req.params.id ?? '').trim();
    if (!incidentId || !/^[A-Za-z0-9_-]{3,80}$/.test(incidentId)) {
      res.status(400).json({ error: 'Invalid incident id format.' });
      return;
    }

    const decision = req.body?.decision;
    if (decision !== 'APPROVE_DISPATCH' && decision !== 'MARK_FALSE_POSITIVE') {
      res.status(400).json({
        error: 'Invalid decision. Expected APPROVE_DISPATCH or MARK_FALSE_POSITIVE.',
      });
      return;
    }

    const note = typeof req.body?.note === 'string' ? req.body.note.slice(0, 400).trim() : '';
    const incidentTitle =
      typeof req.body?.incidentTitle === 'string'
        ? req.body.incidentTitle.slice(0, 200).trim()
        : incidentId;
    const category =
      typeof req.body?.category === 'string' ? req.body.category.slice(0, 60).trim() : 'UNKNOWN';
    const severity =
      typeof req.body?.severity === 'string' ? req.body.severity.slice(0, 20).trim() : 'HIGH';
    const operator =
      typeof req.body?.operator === 'string' && req.body.operator.trim().length > 0
        ? req.body.operator.slice(0, 60).trim()
        : 'Data Ops On-Call';

    const record = appendAuditDecision({
      incidentId,
      incidentTitle,
      category,
      severity,
      decision: decision as HitlDecisionAction,
      operator,
      note:
        note ||
        (decision === 'APPROVE_DISPATCH'
          ? 'Approved for Slack/PagerDuty alert dispatch after Numeric Grounding check.'
          : 'Dismissed as false positive / seasonal variance.'),
    });

    res.status(201).json({ record, auditLog: loadAuditLog() });
  });

  // Retrieve persisted HITL audit log
  app.get('/api/audit-log', (_req, res) => {
    res.json({ auditLog: loadAuditLog() });
  });

  // Run 25-case Golden Evaluation Suite
  app.post('/api/evals/run', async (req, res) => {
    const useLiveLlm = Boolean(req.body?.useLiveLlm && process.env.GEMINI_API_KEY);
    const report = await runEvalSuite(undefined, { useLiveLlm });
    res.json(report);
  });

  return app;
}

async function startServer(): Promise<void> {
  const app = createApp();
  const distDir = path.resolve(process.cwd(), 'dist');

  if (IS_PROD && fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Olist OpsGuard AI running on http://0.0.0.0:${PORT}`);
  });
}

// Start server only when executed directly (allows importing createApp in tests)
const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isDirectExecution) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
