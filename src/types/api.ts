import type {
  FailureScenarioId,
  OlistBaselineBenchmark,
  SellerMetricSummary,
} from '../engine/olistDataset';
import type { DataContractsReport, IdempotentLoadResult } from '../engine/dataContracts';
import type { DailyAnomalyPoint, Incident } from '../engine/anomalyDetector';
import type { TriageResult } from '../engine/triageEngine';
import type { EvalSuiteReport } from '../engine/evalRunner';
import type { HitlAuditRecord } from '../engine/auditStore';

export type {
  FailureScenarioId,
  OlistBaselineBenchmark,
  SellerMetricSummary,
  DataContractsReport,
  IdempotentLoadResult,
  DailyAnomalyPoint,
  Incident,
  TriageResult,
  EvalSuiteReport,
  HitlAuditRecord,
};

export interface FxQuoteResponse {
  currencyPair: 'BRL/PLN';
  rate: number;
  effectiveDate: string;
  tableNo: string;
  source: 'nbp-live' | 'nbp-cache' | 'fallback';
  fetchedAt: string;
}

export interface PlatformStateResponse {
  scenario: FailureScenarioId;
  generatedAt: string;
  latestIngestionTimestamp: string;
  freshnessHours: number;
  summary: {
    totalOrders: number;
    deliveredOrders: number;
    totalGmvBrl: number;
    latestDailyGmvBrl: number;
    avgDailyGmvBrl: number;
    onTimeRatePct: number;
    failedPaymentRatePct: number;
    highRiskSellerCount: number;
    highRiskGmvBrl: number;
    highRiskGmvSharePct: number;
    spearmanRho: number;
    corruptedTimestampRows: number;
    valueAtRiskReportedBrl: number;
    valueAtRiskCorrectedBrl: number;
    collapsedSellerId: string | null;
    collapsedSellerOnTimePct: number | null;
    collapsedSellerReviewScore: number | null;
    volumeDropPct: number;
  };
  benchmark: OlistBaselineBenchmark;
  dailySeries: DailyAnomalyPoint[];
  contracts: DataContractsReport;
  incidents: Incident[];
  detectionStats: {
    totalDaysEvaluated: number;
    anomalyDaysCount: number;
    zScoreTriggeredCount: number;
    iqrTriggeredCount: number;
    llmCallsAvoidedPct: number;
  };
  pipelineStatus: IdempotentLoadResult;
  topRiskSellers: SellerMetricSummary[];
}

export type ActiveTabId = 'overview' | 'contracts' | 'triage' | 'evals' | 'architecture';
