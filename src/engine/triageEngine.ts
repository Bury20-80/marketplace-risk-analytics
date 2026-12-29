// Grounded AI Triage Engine — Gemini Structured Outputs (@google/genai Interactions API)
// with 1-retry self-correction on grounding failure and zero-hallucination deterministic fallback.

import { GoogleGenAI } from '@google/genai';
import type { Incident, IncidentCategory, IncidentSeverity } from './anomalyDetector';
import { verifyNumericGrounding, type NumericGroundingAudit } from './numericGrounding';

export interface TriageResult {
  category: IncidentCategory;
  severity: IncidentSeverity;
  rootCauseSummary: string;
  citedMetrics: Record<string, number | string>;
  recommendedAction: string;
  draftAlertMessage: string;
  groundingAudit: NumericGroundingAudit;
  engineMode: 'gemini-live' | 'gemini-retry-verified' | 'deterministic-verified';
  latencyMs: number;
  estimatedCostUsd: number;
}

export interface TriageOptions {
  useLiveLlm?: boolean;
  apiKey?: string;
}

const VALID_CATEGORIES: ReadonlySet<string> = new Set([
  'DATA_QUALITY_TIMESTAMP',
  'PAYMENT_OUTAGE',
  'SELLER_SLA_RISK',
  'PIPELINE_VOLUME_DROP',
  'FALSE_POSITIVE_SEASONAL',
]);

const VALID_SEVERITIES: ReadonlySet<string> = new Set(['CRITICAL', 'HIGH', 'MEDIUM']);

function numFromSnapshot(
  snapshot: Record<string, number | string>,
  keys: string[],
  fallback = 0
): number {
  for (const k of keys) {
    const val = snapshot[k];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  return fallback;
}

function strFromSnapshot(
  snapshot: Record<string, number | string>,
  keys: string[],
  fallback = ''
): string {
  for (const k of keys) {
    const val = snapshot[k];
    if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  }
  return fallback;
}

// Deterministic classifier that uses ONLY quantitative rules on sqlMetricsSnapshot & failedContracts
export function classifyIncidentDeterministically(incident: Incident): {
  category: IncidentCategory;
  severity: IncidentSeverity;
} {
  const s = incident.sqlMetricsSnapshot;
  const failed = new Set(incident.failedContracts);

  const corruptedRows = numFromSnapshot(s, [
    'corrupted_timestamp_rows',
    'duplicate_order_rows',
    'negative_gmv_rows',
    'schema_violation_rows',
    'failing_rows',
  ]);
  const failedPaymentRate = numFromSnapshot(s, ['failed_payment_rate_pct']);
  const paymentMismatchRows = numFromSnapshot(s, ['payment_mismatch_rows']);
  const volumeDropPct = numFromSnapshot(s, ['volume_drop_pct']);
  const freshnessLag = numFromSnapshot(s, ['freshness_lag_hours']);
  const sellerOnTime = numFromSnapshot(s, ['seller_on_time_pct'], 100);
  const sellerReview = numFromSnapshot(s, ['seller_avg_review_score'], 5);
  const zScore = numFromSnapshot(s, ['gmv_z_score'], 0);
  const seasonalFlag = strFromSnapshot(s, ['seasonal_context', 'calendar_event']);

  // 1. Explicit false positive / seasonal check: no failed contracts, healthy SLA, Z-score >= -2.5
  const hasAnyContractFail = failed.size > 0;
  const hasPaymentFailure = failedPaymentRate >= 5.0 || paymentMismatchRows > 15;
  const hasVolumeFailure = volumeDropPct >= 30.0 || freshnessLag >= 24.0;
  const hasSellerSlaFailure = sellerOnTime < 72.0 || sellerReview < 3.0;
  const hasDataQualityFailure =
    corruptedRows > 0 ||
    failed.has('delivered_after_created_timestamp') ||
    failed.has('unique_not_null_order_id') ||
    failed.has('positive_item_gmv') ||
    failed.has('schema_contract_valid') ||
    failed.has('seller_referential_integrity');

  if (
    !hasAnyContractFail &&
    !hasPaymentFailure &&
    !hasVolumeFailure &&
    !hasSellerSlaFailure &&
    !hasDataQualityFailure &&
    (zScore > -2.5 || seasonalFlag.length > 0)
  ) {
    return { category: 'FALSE_POSITIVE_SEASONAL', severity: 'MEDIUM' };
  }

  // 2. Payment gateway outage
  if (failedPaymentRate >= 5.0 || (failed.has('payment_matches_order_total') && zScore <= -2.0)) {
    return {
      category: 'PAYMENT_OUTAGE',
      severity: failedPaymentRate >= 10 || zScore <= -2.5 ? 'CRITICAL' : 'HIGH',
    };
  }

  // 3. Pipeline volume drop / freshness stall
  if (
    hasVolumeFailure ||
    failed.has('daily_volume_drop_lt_30pct') ||
    failed.has('freshness_under_24h')
  ) {
    return {
      category: 'PIPELINE_VOLUME_DROP',
      severity: volumeDropPct >= 35 || freshnessLag >= 24 ? 'CRITICAL' : 'HIGH',
    };
  }

  // 4. Data quality / timestamp / schema / payment-reconciliation contract failures
  if (hasDataQualityFailure || failed.has('payment_matches_order_total')) {
    return {
      category: 'DATA_QUALITY_TIMESTAMP',
      severity: corruptedRows >= 50 || failed.has('delivered_after_created_timestamp') ? 'CRITICAL' : 'HIGH',
    };
  }

  // 5. Seller SLA risk
  if (hasSellerSlaFailure || strFromSnapshot(s, ['seller_id']).length > 0) {
    return {
      category: 'SELLER_SLA_RISK',
      severity: sellerOnTime < 68 || sellerReview < 2.8 ? 'HIGH' : 'MEDIUM',
    };
  }

  // Fallback to non-critical seasonal if no hard thresholds were breached
  return { category: 'FALSE_POSITIVE_SEASONAL', severity: 'MEDIUM' };
}

function buildDeterministicTriage(incident: Incident, startMs: number): TriageResult {
  const { category, severity } = classifyIncidentDeterministically(incident);
  const s = incident.sqlMetricsSnapshot;

  let rootCauseSummary = '';
  let recommendedAction = '';
  let draftAlertMessage = '';

  if (category === 'DATA_QUALITY_TIMESTAMP') {
    const corrupted = s.corrupted_timestamp_rows ?? s.duplicate_order_rows ?? s.failing_rows ?? s.payment_mismatch_rows ?? s.negative_gmv_rows ?? s.schema_violation_rows;
    const reportedVar = s.reported_var_brl;
    const correctedVar = s.corrected_var_brl;
    const discrepancy = s.var_discrepancy_brl;

    if (reportedVar !== undefined && correctedVar !== undefined) {
      rootCauseSummary = `Data contract failure detected on ${corrupted} rows where delivery timestamps precede order creation, distorting Value at Risk from R$${reportedVar} to R$${correctedVar} (discrepancy R$${discrepancy}).`;
      recommendedAction = `Quarantine the ${corrupted} affected orders in stg_orders, re-run dbt build after timestamp patch, and republish mart_seller_risk with corrected VaR of R$${correctedVar}.`;
      draftAlertMessage = `[${severity}] Olist Data Quality Alert (${incident.id}): ${corrupted} rows failed delivered_after_created_timestamp. Reported VaR R$${reportedVar} vs corrected R$${correctedVar}. Quarantine in stg_orders required before downstream refresh.`;
    } else {
      const checked = s.total_orders_checked ?? s.total_checked;
      rootCauseSummary = `SQL data contract violation detected across ${corrupted} records${checked !== undefined ? ` out of ${checked} checked` : ''} in ${incident.affectedLayer}.`;
      recommendedAction = `Block downstream mart promotion, inspect the ${corrupted} failing rows via the contract SQL query, and execute idempotent UPSERT backfill.`;
      draftAlertMessage = `[${severity}] Olist Data Contract Alert (${incident.id}): ${corrupted} failing rows detected in ${incident.affectedLayer}. Downstream dbt marts paused pending validation.`;
    }
  } else if (category === 'PAYMENT_OUTAGE') {
    const failRate = s.failed_payment_rate_pct;
    const latestGmv = s.latest_daily_gmv_brl;
    const meanGmv = s.rolling_14d_mean_gmv_brl;
    const zScore = s.gmv_z_score;

    rootCauseSummary = `Payment authorization failure rate surged to ${failRate}%, dragging daily GMV to R$${latestGmv} against the trailing mean of R$${meanGmv} (Z-score ${zScore}).`;
    recommendedAction = `Trigger payment gateway failover immediately, reconcile ${s.payment_mismatch_rows ?? 0} uncaptured order rows, and monitor failed payment rate until recovery.`;
    draftAlertMessage = `[${severity}] Payment Outage Alert (${incident.id}): Failed payment rate reached ${failRate}% with daily GMV at R$${latestGmv} (Z-score ${zScore}). Escalated to Payments On-Call for immediate gateway failover.`;
  } else if (category === 'PIPELINE_VOLUME_DROP') {
    const dropPct = s.volume_drop_pct;
    const lag = s.freshness_lag_hours;
    const region = s.missing_region ?? 'regional shard';
    const zScore = s.gmv_z_score;

    rootCauseSummary = `Ingestion volume dropped by ${dropPct}% with freshness lag at ${lag}h and GMV Z-score of ${zScore}, pointing to a broken feed from ${region}.`;
    recommendedAction = `Inspect regional ETL connectors for ${region}, replay missing partitions via idempotent UPSERT loader, and verify freshness drops back under SLA.`;
    draftAlertMessage = `[${severity}] Pipeline Ingestion Alert (${incident.id}): Order volume dropped ${dropPct}% (freshness lag ${lag}h, Z-score ${zScore}) impacting ${region}. Data Engineering paged to restore ingestion shard.`;
  } else if (category === 'SELLER_SLA_RISK') {
    const sellerId = s.seller_id ?? 'flagged_seller';
    const onTime = s.seller_on_time_pct;
    const review = s.seller_avg_review_score;
    const gmv = s.seller_gmv_brl;

    rootCauseSummary = `Seller ${sellerId} breached SLA with on-time delivery falling to ${onTime}% and average review score dropping to ${review}, exposing R$${gmv} in seller GMV.`;
    recommendedAction = `Place ${sellerId} on immediate operational review, audit carrier handoff delays, and throttle featured placement until on-time delivery recovers.`;
    draftAlertMessage = `[${severity}] Seller SLA Alert (${incident.id}): Seller ${sellerId} dropped to ${onTime}% on-time delivery and ${review} avg review score (GMV exposure R$${gmv}). Marketplace Ops review requested.`;
  } else {
    const zScore = s.gmv_z_score ?? 0;
    const dropPct = s.volume_drop_pct ?? 0;
    const context = s.seasonal_context ?? s.calendar_event ?? 'expected seasonal variance';

    rootCauseSummary = `Non-critical variance attributed to ${context} (GMV Z-score ${zScore}, volume delta ${dropPct}%). All SQL data contracts and payment/SLA thresholds remain healthy.`;
    recommendedAction = `Suppress alert dispatch and log as FALSE_POSITIVE_SEASONAL. No engineering intervention required.`;
    draftAlertMessage = `[INFO] Suppressed False Positive (${incident.id}): Variance (${dropPct}%, Z-score ${zScore}) matches ${context} with all data contracts passing. No action required.`;
  }

  const combinedText = `${rootCauseSummary}\n${recommendedAction}\n${draftAlertMessage}`;
  const groundingAudit = verifyNumericGrounding(combinedText, s);
  const latencyMs = Math.max(1, Math.round(performance.now() - startMs));

  return {
    category,
    severity,
    rootCauseSummary,
    citedMetrics: { ...s },
    recommendedAction,
    draftAlertMessage,
    groundingAudit,
    engineMode: 'deterministic-verified',
    latencyMs,
    estimatedCostUsd: 0,
  };
}

interface GeminiTriagePayload {
  category: string;
  severity: string;
  rootCauseSummary: string;
  recommendedAction: string;
  draftAlertMessage: string;
}

const TRIAGE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    category: {
      type: 'string',
      enum: [
        'DATA_QUALITY_TIMESTAMP',
        'PAYMENT_OUTAGE',
        'SELLER_SLA_RISK',
        'PIPELINE_VOLUME_DROP',
        'FALSE_POSITIVE_SEASONAL',
      ],
    },
    severity: {
      type: 'string',
      enum: ['CRITICAL', 'HIGH', 'MEDIUM'],
    },
    rootCauseSummary: { type: 'string' },
    recommendedAction: { type: 'string' },
    draftAlertMessage: { type: 'string' },
  },
  required: ['category', 'severity', 'rootCauseSummary', 'recommendedAction', 'draftAlertMessage'],
};

async function callGeminiTriageOnce(
  ai: GoogleGenAI,
  incident: Incident,
  rejectedNumbers?: string[]
): Promise<GeminiTriagePayload> {
  const retryClause =
    rejectedNumbers && rejectedNumbers.length > 0
      ? `\n\nCRITICAL CORRECTION: Your previous output included UNGROUNDED numbers that do NOT exist in sqlMetricsSnapshot: [${rejectedNumbers.join(', ')}]. Remove those numbers completely and cite ONLY exact numeric values present in sqlMetricsSnapshot.`
      : '';

  const prompt = `Analyze this verified Olist OpsGuard AI incident and return strict JSON.

Incident ID: ${incident.id}
Title: ${incident.title}
Detection Method: ${incident.detectionMethod}
Affected Layer: ${incident.affectedLayer}
Failed Data Contracts: ${incident.failedContracts.length > 0 ? incident.failedContracts.join(', ') : 'NONE'}
SQL Metrics Snapshot (ONLY ALLOWED NUMERIC SOURCE OF TRUTH):
${JSON.stringify(incident.sqlMetricsSnapshot, null, 2)}

Classification Rules:
- FALSE_POSITIVE_SEASONAL: No failed data contracts, normal seasonal/weekend/promotional fluctuation (Z-score > -2.5, failed_payment_rate_pct < 5, volume_drop_pct < 30, seller_on_time_pct >= 72).
- DATA_QUALITY_TIMESTAMP: Failed timestamp, duplicate key, negative GMV, schema, or payment reconciliation data contract.
- PAYMENT_OUTAGE: Elevated failed_payment_rate_pct (>= 5%) with revenue drop.
- PIPELINE_VOLUME_DROP: Volume drop >= 30% or freshness_lag_hours >= 24.
- SELLER_SLA_RISK: Seller on-time rate < 72% or review score < 3.0.

STRICT NUMERIC GROUNDING RULE:
Every single number, currency amount, or percentage you write in rootCauseSummary, recommendedAction, and draftAlertMessage MUST appear verbatim (within 0.5% rounding) in SQL Metrics Snapshot above. NEVER invent thresholds, SLA targets, counts, or estimates that are not in sqlMetricsSnapshot.${retryClause}`;

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: prompt,
    system_instruction:
      'You are an autonomous data reliability engineer for Olist marketplace. Respond ONLY in strict JSON matching the schema. Never invent or extrapolate any numeric figure outside the provided sqlMetricsSnapshot.',
    generation_config: { thinking_level: 'low' },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: TRIAGE_JSON_SCHEMA,
    },
    store: false,
  });

  const rawText = interaction.output_text?.trim() ?? '';
  if (!rawText) {
    throw new Error('Empty output_text from Gemini Interactions API');
  }
  return JSON.parse(rawText) as GeminiTriagePayload;
}

export async function runGroundedTriage(
  incident: Incident,
  options: TriageOptions = {}
): Promise<TriageResult> {
  const startMs = performance.now();
  const apiKey = options.apiKey ?? process.env.GEMINI_API_KEY;
  const shouldCallGemini = Boolean(options.useLiveLlm && apiKey && apiKey.trim().length > 0);

  if (!shouldCallGemini) {
    return buildDeterministicTriage(incident, startMs);
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    // Attempt 1: Live Gemini Structured Outputs
    const first = await callGeminiTriageOnce(ai, incident);
    const firstText = `${first.rootCauseSummary}\n${first.recommendedAction}\n${first.draftAlertMessage}`;
    const firstAudit = verifyNumericGrounding(firstText, incident.sqlMetricsSnapshot);

    const estimatedSingleCostUsd = 0.00042;

    if (
      firstAudit.passed &&
      VALID_CATEGORIES.has(first.category) &&
      VALID_SEVERITIES.has(first.severity)
    ) {
      return {
        category: first.category as IncidentCategory,
        severity: first.severity as IncidentSeverity,
        rootCauseSummary: first.rootCauseSummary,
        citedMetrics: { ...incident.sqlMetricsSnapshot },
        recommendedAction: first.recommendedAction,
        draftAlertMessage: first.draftAlertMessage,
        groundingAudit: firstAudit,
        engineMode: 'gemini-live',
        latencyMs: Math.max(1, Math.round(performance.now() - startMs)),
        estimatedCostUsd: estimatedSingleCostUsd,
      };
    }

    // Attempt 2: 1 automatic retry with explicit list of rejected ungrounded numbers
    const rejectedTokens = firstAudit.ungroundedNumbers.map((u) => u.rawToken);
    const second = await callGeminiTriageOnce(ai, incident, rejectedTokens);
    const secondText = `${second.rootCauseSummary}\n${second.recommendedAction}\n${second.draftAlertMessage}`;
    const secondAudit = verifyNumericGrounding(secondText, incident.sqlMetricsSnapshot);

    if (
      secondAudit.passed &&
      VALID_CATEGORIES.has(second.category) &&
      VALID_SEVERITIES.has(second.severity)
    ) {
      return {
        category: second.category as IncidentCategory,
        severity: second.severity as IncidentSeverity,
        rootCauseSummary: second.rootCauseSummary,
        citedMetrics: { ...incident.sqlMetricsSnapshot },
        recommendedAction: second.recommendedAction,
        draftAlertMessage: second.draftAlertMessage,
        groundingAudit: secondAudit,
        engineMode: 'gemini-retry-verified',
        latencyMs: Math.max(1, Math.round(performance.now() - startMs)),
        estimatedCostUsd: estimatedSingleCostUsd * 2,
      };
    }

    // Second failure -> guaranteed 0% numeric hallucination via verified deterministic template
    const fallback = buildDeterministicTriage(incident, startMs);
    return {
      ...fallback,
      estimatedCostUsd: estimatedSingleCostUsd * 2,
    };
  } catch {
    // Graceful fallback when API key is missing, rate-limited, or unreachable
    return buildDeterministicTriage(incident, startMs);
  }
}
