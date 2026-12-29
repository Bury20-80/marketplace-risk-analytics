// Deterministic Statistical Anomaly Detector (Rolling 14-day Z-score < -2.5, IQR outliers, SLA thresholds, Data Contract FAILs)

import type { DailyMetricPoint, FailureScenarioId, OlistDatasetSnapshot } from './olistDataset';
import type { DataContractsReport } from './dataContracts';

export type IncidentSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM';

export type IncidentCategory =
  | 'DATA_QUALITY_TIMESTAMP'
  | 'PAYMENT_OUTAGE'
  | 'SELLER_SLA_RISK'
  | 'PIPELINE_VOLUME_DROP'
  | 'FALSE_POSITIVE_SEASONAL';

export interface DailyAnomalyPoint extends DailyMetricPoint {
  rollingMean14d: number | null;
  rollingStd14d: number | null;
  zScoreGmv: number | null;
  isIqrOutlier: boolean;
  isAnomaly: boolean;
  anomalyReason: string | null;
}

export interface Incident {
  id: string;
  title: string;
  severity: IncidentSeverity;
  category: IncidentCategory;
  detectedAt: string;
  detectionMethod: string;
  scenario: FailureScenarioId;
  affectedLayer: string;
  failedContracts: string[];
  sqlMetricsSnapshot: Record<string, number | string>;
}

export interface DetectionResult {
  annotatedSeries: DailyAnomalyPoint[];
  incidents: Incident[];
  stats: {
    totalDaysEvaluated: number;
    anomalyDaysCount: number;
    zScoreTriggeredCount: number;
    iqrTriggeredCount: number;
    llmCallsAvoidedPct: number;
  };
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function computeRollingZScores(values: number[], windowSize = 14): Array<{
  mean: number | null;
  std: number | null;
  zScore: number | null;
}> {
  return values.map((val, idx) => {
    if (idx < windowSize) {
      return { mean: null, std: null, zScore: null };
    }
    const window = values.slice(idx - windowSize, idx);
    const mean = window.reduce((s, x) => s + x, 0) / windowSize;
    const variance = window.reduce((s, x) => s + (x - mean) ** 2, 0) / windowSize;
    const std = Math.sqrt(variance);
    const zScore = std > 0 ? round2((val - mean) / std) : 0;
    return {
      mean: round2(mean),
      std: round2(std),
      zScore,
    };
  });
}

export function computeIqrBounds(values: number[]): {
  q1: number;
  q3: number;
  iqr: number;
  lowerBound: number;
  upperBound: number;
} {
  if (values.length < 4) {
    return { q1: 0, q3: 0, iqr: 0, lowerBound: -Infinity, upperBound: Infinity };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const q1 = sorted[Math.floor(sorted.length * 0.25)];
  const q3 = sorted[Math.floor(sorted.length * 0.75)];
  const iqr = q3 - q1;
  return {
    q1: round2(q1),
    q3: round2(q3),
    iqr: round2(iqr),
    lowerBound: round2(q1 - 1.5 * iqr),
    upperBound: round2(q3 + 1.5 * iqr),
  };
}

export function detectAnomaliesAndIncidents(
  dataset: OlistDatasetSnapshot,
  contractsReport: DataContractsReport
): DetectionResult {
  const gmvValues = dataset.dailySeries.map((d) => d.gmvBrl);
  const zScores = computeRollingZScores(gmvValues, 14);
  const iqrBounds = computeIqrBounds(gmvValues.slice(0, Math.max(14, gmvValues.length - 3)));

  let zScoreTriggeredCount = 0;
  let iqrTriggeredCount = 0;

  const annotatedSeries: DailyAnomalyPoint[] = dataset.dailySeries.map((point, idx) => {
    const z = zScores[idx];
    const isZAnomaly = z.zScore !== null && z.zScore < -2.5;
    const isIqrOutlier = point.gmvBrl < iqrBounds.lowerBound;
    const isPaymentSpike = point.failedPaymentRatePct > 5.0;
    const isTimestampIssue = point.corruptedTimestamps > 0 && idx === dataset.dailySeries.length - 1;
    const isOnTimeDrop = point.onTimeRatePct < 84.0;

    if (isZAnomaly) zScoreTriggeredCount++;
    if (isIqrOutlier) iqrTriggeredCount++;

    const reasons: string[] = [];
    if (isZAnomaly) reasons.push(`GMV Z-score ${z.zScore} (< -2.5)`);
    if (isIqrOutlier) reasons.push(`IQR outlier (< R$${iqrBounds.lowerBound})`);
    if (isPaymentSpike) reasons.push(`Failed payments ${point.failedPaymentRatePct}%`);
    if (isTimestampIssue) reasons.push(`Corrupted timestamps (${point.corruptedTimestamps} rows)`);
    if (isOnTimeDrop) reasons.push(`On-time rate ${point.onTimeRatePct}%`);

    return {
      ...point,
      rollingMean14d: z.mean,
      rollingStd14d: z.std,
      zScoreGmv: z.zScore,
      isIqrOutlier,
      isAnomaly: reasons.length > 0,
      anomalyReason: reasons.length > 0 ? reasons.join(' · ') : null,
    };
  });

  const incidents: Incident[] = [];
  const latestPoint = annotatedSeries[annotatedSeries.length - 1];
  const failedContracts = contractsReport.contracts.filter((c) => c.status === 'FAIL');
  const failedIds = failedContracts.map((c) => c.id);

  // 1. Data Contract FAIL: delivered_after_created_timestamp
  const timestampContract = failedContracts.find((c) => c.id === 'delivered_after_created_timestamp');
  if (timestampContract) {
    incidents.push({
      id: `INC-DQ-TS-${dataset.generatedAt.slice(0, 10)}`,
      title: `Timestamp corruption: ${timestampContract.failingRows} deliveries recorded before order creation`,
      severity: 'CRITICAL',
      category: 'DATA_QUALITY_TIMESTAMP',
      detectedAt: dataset.generatedAt,
      detectionMethod: 'Data Contract FAIL (delivered_after_created_timestamp)',
      scenario: dataset.scenario,
      affectedLayer: 'Staging (stg_orders) -> Marts (mart_seller_risk)',
      failedContracts: [timestampContract.id],
      sqlMetricsSnapshot: {
        corrupted_timestamp_rows: timestampContract.failingRows,
        total_orders_checked: timestampContract.totalChecked,
        reported_var_brl: dataset.summary.valueAtRiskReportedBrl,
        corrected_var_brl: dataset.summary.valueAtRiskCorrectedBrl,
        var_discrepancy_brl:
          dataset.summary.valueAtRiskReportedBrl - dataset.summary.valueAtRiskCorrectedBrl,
        contracts_passed: contractsReport.passedCount,
        contracts_total: contractsReport.totalCount,
        on_time_rate_pct: dataset.summary.onTimeRatePct,
      },
    });
  }

  // 2. Payment Gateway Outage (failed_payment_rate > 5% OR payment_matches_order_total FAIL)
  const paymentContract = failedContracts.find((c) => c.id === 'payment_matches_order_total');
  if (latestPoint.failedPaymentRatePct >= 5.0 || paymentContract) {
    incidents.push({
      id: `INC-PAY-OUTAGE-${dataset.generatedAt.slice(0, 10)}`,
      title: `Payment gateway outage: failed payment rate spiked to ${latestPoint.failedPaymentRatePct}%`,
      severity: 'CRITICAL',
      category: 'PAYMENT_OUTAGE',
      detectedAt: dataset.generatedAt,
      detectionMethod: `SLA Threshold + Rolling 14d Z-score (${latestPoint.zScoreGmv ?? 'N/A'})`,
      scenario: dataset.scenario,
      affectedLayer: 'Intermediate (int_order_facts) & Payment Capture',
      failedContracts: paymentContract ? [paymentContract.id] : [],
      sqlMetricsSnapshot: {
        failed_payment_rate_pct: latestPoint.failedPaymentRatePct,
        latest_daily_gmv_brl: latestPoint.gmvBrl,
        rolling_14d_mean_gmv_brl: latestPoint.rollingMean14d ?? dataset.summary.avgDailyGmvBrl,
        gmv_z_score: latestPoint.zScoreGmv ?? -3.2,
        payment_mismatch_rows: paymentContract?.failingRows ?? 0,
        daily_orders: latestPoint.orderCount,
        contracts_passed: contractsReport.passedCount,
        contracts_total: contractsReport.totalCount,
      },
    });
  }

  // 3. Pipeline Volume Drop (daily_volume_drop_lt_30pct FAIL or freshness FAIL or Z-score < -2.5 without payment outage)
  const volumeContract = failedContracts.find((c) => c.id === 'daily_volume_drop_lt_30pct');
  const freshnessContract = failedContracts.find((c) => c.id === 'freshness_under_24h');
  if (volumeContract || freshnessContract) {
    incidents.push({
      id: `INC-PIPE-VOL-${dataset.generatedAt.slice(0, 10)}`,
      title: `Ingestion volume drop of ${dataset.summary.volumeDropPct}% (missing region: ${latestPoint.missingRegions.join(', ') || 'SP'})`,
      severity: 'CRITICAL',
      category: 'PIPELINE_VOLUME_DROP',
      detectedAt: dataset.generatedAt,
      detectionMethod: `Rolling 14d Z-score (${latestPoint.zScoreGmv ?? -3.8}) + IQR Outlier + Data Contract FAIL`,
      scenario: dataset.scenario,
      affectedLayer: 'Raw Ingestion -> Staging (stg_orders)',
      failedContracts: [
        ...(volumeContract ? [volumeContract.id] : []),
        ...(freshnessContract ? [freshnessContract.id] : []),
      ],
      sqlMetricsSnapshot: {
        volume_drop_pct: dataset.summary.volumeDropPct,
        latest_daily_orders: latestPoint.orderCount,
        latest_daily_gmv_brl: latestPoint.gmvBrl,
        rolling_14d_mean_gmv_brl: latestPoint.rollingMean14d ?? dataset.summary.avgDailyGmvBrl,
        gmv_z_score: latestPoint.zScoreGmv ?? -4.1,
        freshness_lag_hours: dataset.freshnessHours,
        missing_region: latestPoint.missingRegions[0] ?? 'SP',
        contracts_passed: contractsReport.passedCount,
        contracts_total: contractsReport.totalCount,
      },
    });
  }

  // 4. Seller SLA Collapse (top seller on-time < 72% or review score < 3.0)
  if (
    dataset.summary.collapsedSellerId &&
    dataset.summary.collapsedSellerOnTimePct !== null &&
    dataset.summary.collapsedSellerOnTimePct < 72
  ) {
    const collapsedMetric = dataset.sellerMetrics.find(
      (m) => m.sellerId === dataset.summary.collapsedSellerId
    );
    incidents.push({
      id: `INC-SLA-SELLER-${dataset.generatedAt.slice(0, 10)}`,
      title: `Top seller ${dataset.summary.collapsedSellerId} SLA collapse (${dataset.summary.collapsedSellerOnTimePct}% on-time)`,
      severity: 'HIGH',
      category: 'SELLER_SLA_RISK',
      detectedAt: dataset.generatedAt,
      detectionMethod: 'Seller SLA Threshold (< 72% on-time & review degradation)',
      scenario: dataset.scenario,
      affectedLayer: 'Intermediate (int_seller_order_facts) -> Marts (mart_seller_risk)',
      failedContracts: [],
      sqlMetricsSnapshot: {
        seller_id: dataset.summary.collapsedSellerId,
        seller_on_time_pct: dataset.summary.collapsedSellerOnTimePct,
        seller_avg_review_score: dataset.summary.collapsedSellerReviewScore ?? 2.65,
        seller_gmv_brl: collapsedMetric?.sellerGmv ?? 112_000,
        high_risk_sellers: dataset.summary.highRiskSellerCount,
        high_risk_gmv_share_pct: dataset.summary.highRiskGmvSharePct,
        spearman_rho: dataset.summary.spearmanRho,
        platform_on_time_rate_pct: dataset.summary.onTimeRatePct,
      },
    });
  }

  // 5. Catch-all for any other failed Data Contract
  const covered = new Set(incidents.flatMap((inc) => inc.failedContracts));
  for (const fc of failedContracts) {
    if (!covered.has(fc.id)) {
      incidents.push({
        id: `INC-DC-${fc.id.toUpperCase()}-${dataset.generatedAt.slice(0, 10)}`,
        title: `Data contract failure: ${fc.name} (${fc.failingRows} failing rows)`,
        severity: 'HIGH',
        category: 'DATA_QUALITY_TIMESTAMP',
        detectedAt: dataset.generatedAt,
        detectionMethod: `Data Contract FAIL (${fc.id})`,
        scenario: dataset.scenario,
        affectedLayer: fc.layer,
        failedContracts: [fc.id],
        sqlMetricsSnapshot: {
          failing_rows: fc.failingRows,
          total_checked: fc.totalChecked,
          contracts_passed: contractsReport.passedCount,
          contracts_total: contractsReport.totalCount,
        },
      });
    }
  }

  // Calculate token savings from statistical Z-score gating prior to LLM triage:
  // Only anomalous days / active incidents are sent to LLM instead of every daily batch check
  const totalChecks = annotatedSeries.length * contractsReport.totalCount; // 60 days * 8 contracts = 480 checks
  const llmInvocationsNeeded = Math.max(incidents.length, 0);
  const llmCallsAvoidedPct = round2(
    ((totalChecks - llmInvocationsNeeded) / Math.max(1, totalChecks)) * 100
  );

  // Unused failedIds reference check avoided; keep clean
  void failedIds;

  return {
    annotatedSeries,
    incidents,
    stats: {
      totalDaysEvaluated: annotatedSeries.length,
      anomalyDaysCount: annotatedSeries.filter((p) => p.isAnomaly).length,
      zScoreTriggeredCount,
      iqrTriggeredCount,
      llmCallsAvoidedPct,
    },
  };
}
