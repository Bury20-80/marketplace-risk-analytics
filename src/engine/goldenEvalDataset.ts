// 25-Case Golden Evaluation Dataset for Olist OpsGuard AI (5 categories x 5 realistic cases)

import type { Incident, IncidentCategory, IncidentSeverity } from './anomalyDetector';

export interface GoldenEvalCase {
  caseId: string;
  label: string;
  expectedCategory: IncidentCategory;
  expectedCriticalOrActionable: boolean;
  incident: Incident;
}

function makeIncident(
  id: string,
  title: string,
  severity: IncidentSeverity,
  categoryHint: IncidentCategory,
  detectionMethod: string,
  affectedLayer: string,
  failedContracts: string[],
  sqlMetricsSnapshot: Record<string, number | string>
): Incident {
  return {
    id,
    title,
    severity,
    category: categoryHint,
    detectedAt: '2026-06-15T18:00:00.000Z',
    detectionMethod,
    scenario: 'BASELINE',
    affectedLayer,
    failedContracts,
    sqlMetricsSnapshot,
  };
}

export const GOLDEN_EVAL_DATASET: GoldenEvalCase[] = [
  // =========================================================================
  // 1. DATA_QUALITY_TIMESTAMP (5 cases)
  // =========================================================================
  {
    caseId: 'EVAL-DQ-01',
    label: 'Delivered before created timestamp corruption (1,292 rows, VaR R$177K -> R$163K)',
    expectedCategory: 'DATA_QUALITY_TIMESTAMP',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-DQ-01',
      'Timestamp corruption on 1,292 deliveries',
      'CRITICAL',
      'DATA_QUALITY_TIMESTAMP',
      'Data Contract FAIL (delivered_after_created_timestamp)',
      'Staging (stg_orders)',
      ['delivered_after_created_timestamp'],
      {
        corrupted_timestamp_rows: 1292,
        total_orders_checked: 9340,
        reported_var_brl: 177000,
        corrected_var_brl: 163000,
        var_discrepancy_brl: 14000,
        on_time_rate_pct: 93.15,
      }
    ),
  },
  {
    caseId: 'EVAL-DQ-02',
    label: 'Duplicate order_id fan-out in int_order_facts (84 duplicate keys)',
    expectedCategory: 'DATA_QUALITY_TIMESTAMP',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-DQ-02',
      'Duplicate order_id fan-out detected in int_order_facts',
      'CRITICAL',
      'DATA_QUALITY_TIMESTAMP',
      'Data Contract FAIL (unique_not_null_order_id)',
      'Intermediate (int_order_facts)',
      ['unique_not_null_order_id'],
      {
        duplicate_order_rows: 84,
        total_orders_checked: 9424,
        contracts_passed: 7,
        contracts_total: 8,
      }
    ),
  },
  {
    caseId: 'EVAL-DQ-03',
    label: 'Payment total vs item GMV mismatch on delivered batch (142 orders)',
    expectedCategory: 'DATA_QUALITY_TIMESTAMP',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-DQ-03',
      'Payment reconciliation drift on 142 delivered orders',
      'HIGH',
      'DATA_QUALITY_TIMESTAMP',
      'Data Contract FAIL (payment_matches_order_total)',
      'Intermediate (int_order_facts)',
      ['payment_matches_order_total'],
      {
        payment_mismatch_rows: 142,
        total_orders_checked: 9300,
        gmv_z_score: -0.4,
        failed_payment_rate_pct: 0.9,
      }
    ),
  },
  {
    caseId: 'EVAL-DQ-04',
    label: 'Negative item GMV rows injected into stg_order_items (37 items)',
    expectedCategory: 'DATA_QUALITY_TIMESTAMP',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-DQ-04',
      'Negative item GMV detected in staging layer',
      'HIGH',
      'DATA_QUALITY_TIMESTAMP',
      'Data Contract FAIL (positive_item_gmv)',
      'Staging (stg_order_items)',
      ['positive_item_gmv'],
      {
        negative_gmv_rows: 37,
        total_checked: 9780,
        contracts_passed: 7,
        contracts_total: 8,
      }
    ),
  },
  {
    caseId: 'EVAL-DQ-05',
    label: 'Schema contract violation with malformed state codes (63 rows)',
    expectedCategory: 'DATA_QUALITY_TIMESTAMP',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-DQ-05',
      'Schema contract invalid customer_state formatting',
      'HIGH',
      'DATA_QUALITY_TIMESTAMP',
      'Data Contract FAIL (schema_contract_valid)',
      'Marts (int_order_facts)',
      ['schema_contract_valid'],
      {
        schema_violation_rows: 63,
        total_orders_checked: 9310,
        contracts_passed: 7,
        contracts_total: 8,
      }
    ),
  },

  // =========================================================================
  // 2. PAYMENT_OUTAGE (5 cases)
  // =========================================================================
  {
    caseId: 'EVAL-PAY-01',
    label: 'Primary payment gateway outage (18.4% failed payments, Z-score -3.6)',
    expectedCategory: 'PAYMENT_OUTAGE',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-PAY-01',
      'Payment gateway failure rate spiked to 18.4%',
      'CRITICAL',
      'PAYMENT_OUTAGE',
      'SLA Threshold + Rolling 14d Z-score (-3.6)',
      'Payment Capture & int_order_facts',
      ['payment_matches_order_total'],
      {
        failed_payment_rate_pct: 18.4,
        latest_daily_gmv_brl: 19420,
        rolling_14d_mean_gmv_brl: 28950,
        gmv_z_score: -3.6,
        payment_mismatch_rows: 48,
      }
    ),
  },
  {
    caseId: 'EVAL-PAY-02',
    label: 'Credit card acquirer timeout wave (14.2% failures, Z-score -3.1)',
    expectedCategory: 'PAYMENT_OUTAGE',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-PAY-02',
      'Card acquirer timeout causing 14.2% checkout rejection',
      'CRITICAL',
      'PAYMENT_OUTAGE',
      'SLA Threshold + Rolling 14d Z-score (-3.1)',
      'Payment Capture',
      ['payment_matches_order_total'],
      {
        failed_payment_rate_pct: 14.2,
        latest_daily_gmv_brl: 21100,
        rolling_14d_mean_gmv_brl: 29100,
        gmv_z_score: -3.1,
        payment_mismatch_rows: 39,
      }
    ),
  },
  {
    caseId: 'EVAL-PAY-03',
    label: 'Boleto & instant settlement processor degradation (11.8% failure)',
    expectedCategory: 'PAYMENT_OUTAGE',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-PAY-03',
      'Settlement gateway returning 503 on 11.8% of orders',
      'CRITICAL',
      'PAYMENT_OUTAGE',
      'SLA Threshold (> 5% failed payments)',
      'Payment Capture',
      ['payment_matches_order_total'],
      {
        failed_payment_rate_pct: 11.8,
        latest_daily_gmv_brl: 22850,
        rolling_14d_mean_gmv_brl: 28700,
        gmv_z_score: -2.7,
        payment_mismatch_rows: 31,
      }
    ),
  },
  {
    caseId: 'EVAL-PAY-04',
    label: 'Anti-fraud webhook latency spike (8.6% rejected checkouts)',
    expectedCategory: 'PAYMENT_OUTAGE',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-PAY-04',
      'Anti-fraud timeout spiking failed payments to 8.6%',
      'HIGH',
      'PAYMENT_OUTAGE',
      'SLA Threshold (> 5% failed payments)',
      'Checkout Payment Gateway',
      [],
      {
        failed_payment_rate_pct: 8.6,
        latest_daily_gmv_brl: 24300,
        rolling_14d_mean_gmv_brl: 28800,
        gmv_z_score: -2.2,
        payment_mismatch_rows: 19,
      }
    ),
  },
  {
    caseId: 'EVAL-PAY-05',
    label: 'Installment authorization outage during peak afternoon (22.5% failed)',
    expectedCategory: 'PAYMENT_OUTAGE',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-PAY-05',
      'Installment gateway outage at 22.5% rejection rate',
      'CRITICAL',
      'PAYMENT_OUTAGE',
      'SLA Threshold + Rolling 14d Z-score (-4.2)',
      'Payment Capture & int_order_facts',
      ['payment_matches_order_total'],
      {
        failed_payment_rate_pct: 22.5,
        latest_daily_gmv_brl: 16890,
        rolling_14d_mean_gmv_brl: 29040,
        gmv_z_score: -4.2,
        payment_mismatch_rows: 64,
      }
    ),
  },

  // =========================================================================
  // 3. SELLER_SLA_RISK (5 cases)
  // =========================================================================
  {
    caseId: 'EVAL-SLA-01',
    label: 'Top anchor seller_low_001 on-time collapses to 64.2% and review 2.68',
    expectedCategory: 'SELLER_SLA_RISK',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-SLA-01',
      'Top seller SLA collapse below 72% on-time',
      'HIGH',
      'SELLER_SLA_RISK',
      'Seller SLA Threshold (< 72% on-time)',
      'Marts (mart_seller_risk)',
      [],
      {
        seller_id: 'seller_low_001',
        seller_on_time_pct: 64.2,
        seller_avg_review_score: 2.68,
        seller_gmv_brl: 118400,
        high_risk_sellers: 15,
        spearman_rho: -0.45,
      }
    ),
  },
  {
    caseId: 'EVAL-SLA-02',
    label: 'Auto category seller_high_003 on-time drops to 58.5% with 2.41 reviews',
    expectedCategory: 'SELLER_SLA_RISK',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-SLA-02',
      'Auto category HIGH-risk seller severe SLA breach',
      'HIGH',
      'SELLER_SLA_RISK',
      'Seller SLA Threshold (< 72% on-time)',
      'Marts (mart_category_risk)',
      [],
      {
        seller_id: 'seller_high_003',
        seller_on_time_pct: 58.5,
        seller_avg_review_score: 2.41,
        seller_gmv_brl: 42300,
        high_risk_gmv_share_pct: 6.84,
      }
    ),
  },
  {
    caseId: 'EVAL-SLA-03',
    label: 'High-value MEDIUM seller_med_004 crosses HIGH-risk review floor (2.82)',
    expectedCategory: 'SELLER_SLA_RISK',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-SLA-03',
      'High-value seller review score fell to 2.82',
      'HIGH',
      'SELLER_SLA_RISK',
      'Seller Risk Tier Escalation (review < 3.0)',
      'Marts (mart_seller_risk)',
      [],
      {
        seller_id: 'seller_med_004',
        seller_on_time_pct: 70.4,
        seller_avg_review_score: 2.82,
        seller_gmv_brl: 76500,
        high_risk_sellers: 15,
      }
    ),
  },
  {
    caseId: 'EVAL-SLA-04',
    label: 'Carrier handoff backlog pushes seller_med_011 on-time to 67.9%',
    expectedCategory: 'SELLER_SLA_RISK',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-SLA-04',
      'Carrier handoff SLA breach on seller_med_011',
      'HIGH',
      'SELLER_SLA_RISK',
      'Seller SLA Threshold (< 72% on-time)',
      'Intermediate (int_seller_order_facts)',
      [],
      {
        seller_id: 'seller_med_011',
        seller_on_time_pct: 67.9,
        seller_avg_review_score: 2.94,
        seller_gmv_brl: 54900,
        platform_on_time_rate_pct: 91.8,
      }
    ),
  },
  {
    caseId: 'EVAL-SLA-05',
    label: 'Electronics merchant seller_low_009 delayed dispatch (69.1% on-time)',
    expectedCategory: 'SELLER_SLA_RISK',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-SLA-05',
      'Electronics seller SLA drop to 69.1% on-time',
      'HIGH',
      'SELLER_SLA_RISK',
      'Seller SLA Threshold (< 72% on-time)',
      'Marts (mart_seller_risk)',
      [],
      {
        seller_id: 'seller_low_009',
        seller_on_time_pct: 69.1,
        seller_avg_review_score: 3.12,
        seller_gmv_brl: 63200,
        spearman_rho: -0.45,
      }
    ),
  },

  // =========================================================================
  // 4. PIPELINE_VOLUME_DROP (5 cases)
  // =========================================================================
  {
    caseId: 'EVAL-PIPE-01',
    label: 'SP region ingestion shard disconnected (-41.8% volume, 29.4h lag)',
    expectedCategory: 'PIPELINE_VOLUME_DROP',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-PIPE-01',
      'Regional ingestion drop of 41.8% missing SP shard',
      'CRITICAL',
      'PIPELINE_VOLUME_DROP',
      'Rolling 14d Z-score (-4.3) + Data Contract FAIL',
      'Raw Ingestion -> stg_orders',
      ['daily_volume_drop_lt_30pct', 'freshness_under_24h'],
      {
        volume_drop_pct: 41.8,
        latest_daily_orders: 91,
        latest_daily_gmv_brl: 16850,
        gmv_z_score: -4.3,
        freshness_lag_hours: 29.4,
        missing_region: 'SP',
      }
    ),
  },
  {
    caseId: 'EVAL-PIPE-02',
    label: 'Southeast ETL batch truncated (-36.5% daily orders, Z-score -3.5)',
    expectedCategory: 'PIPELINE_VOLUME_DROP',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-PIPE-02',
      'Daily order ingestion dropped 36.5% vs 14d mean',
      'CRITICAL',
      'PIPELINE_VOLUME_DROP',
      'Data Contract FAIL (daily_volume_drop_lt_30pct)',
      'Raw Ingestion',
      ['daily_volume_drop_lt_30pct'],
      {
        volume_drop_pct: 36.5,
        latest_daily_orders: 99,
        latest_daily_gmv_brl: 18420,
        gmv_z_score: -3.5,
        freshness_lag_hours: 18.2,
        missing_region: 'RJ',
      }
    ),
  },
  {
    caseId: 'EVAL-PIPE-03',
    label: 'Airflow DAG stalled causing 31.5h freshness breach',
    expectedCategory: 'PIPELINE_VOLUME_DROP',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-PIPE-03',
      'Ingestion freshness SLA breached at 31.5 hours',
      'CRITICAL',
      'PIPELINE_VOLUME_DROP',
      'Data Contract FAIL (freshness_under_24h)',
      'Raw Ingestion',
      ['freshness_under_24h'],
      {
        volume_drop_pct: 32.1,
        latest_daily_orders: 104,
        latest_daily_gmv_brl: 19200,
        gmv_z_score: -2.9,
        freshness_lag_hours: 31.5,
        missing_region: 'MG',
      }
    ),
  },
  {
    caseId: 'EVAL-PIPE-04',
    label: 'CDC replication lag drops 48.2% of southern orders (RS/PR)',
    expectedCategory: 'PIPELINE_VOLUME_DROP',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-PIPE-04',
      'CDC consumer lag dropped 48.2% of daily orders',
      'CRITICAL',
      'PIPELINE_VOLUME_DROP',
      'Rolling 14d Z-score (-4.8) + IQR Outlier',
      'Raw CDC -> stg_orders',
      ['daily_volume_drop_lt_30pct'],
      {
        volume_drop_pct: 48.2,
        latest_daily_orders: 81,
        latest_daily_gmv_brl: 14900,
        gmv_z_score: -4.8,
        freshness_lag_hours: 25.6,
        missing_region: 'RS',
      }
    ),
  },
  {
    caseId: 'EVAL-PIPE-05',
    label: 'Webhook ingestion collector paused (-34.4% orders, 26.0h lag)',
    expectedCategory: 'PIPELINE_VOLUME_DROP',
    expectedCriticalOrActionable: true,
    incident: makeIncident(
      'CASE-PIPE-05',
      'Order webhook collector stalled for 26.0h',
      'CRITICAL',
      'PIPELINE_VOLUME_DROP',
      'Data Contract FAIL (daily_volume_drop_lt_30pct, freshness_under_24h)',
      'Raw Ingestion',
      ['daily_volume_drop_lt_30pct', 'freshness_under_24h'],
      {
        volume_drop_pct: 34.4,
        latest_daily_orders: 102,
        latest_daily_gmv_brl: 18750,
        gmv_z_score: -3.2,
        freshness_lag_hours: 26.0,
        missing_region: 'BA',
      }
    ),
  },

  // =========================================================================
  // 5. FALSE_POSITIVE_SEASONAL (5 cases — MUST reject as non-critical!)
  // =========================================================================
  {
    caseId: 'EVAL-FP-01',
    label: 'Normal Sunday traffic dip (-8.4% volume, Z-score -1.1, 8/8 contracts PASS)',
    expectedCategory: 'FALSE_POSITIVE_SEASONAL',
    expectedCriticalOrActionable: false,
    incident: makeIncident(
      'CASE-FP-01',
      'Mild Sunday GMV dip within normal seasonal band',
      'MEDIUM',
      'FALSE_POSITIVE_SEASONAL',
      'Soft Watchlist Check (Z-score -1.1)',
      'Platform Monitoring',
      [],
      {
        volume_drop_pct: 8.4,
        gmv_z_score: -1.1,
        failed_payment_rate_pct: 0.9,
        freshness_lag_hours: 1.4,
        seller_on_time_pct: 93.2,
        seasonal_context: 'normal Sunday weekend dip',
      }
    ),
  },
  {
    caseId: 'EVAL-FP-02',
    label: 'Post-promo cooldown after Flash Sale (-14.2% vs promo spike, Z-score -1.6)',
    expectedCategory: 'FALSE_POSITIVE_SEASONAL',
    expectedCriticalOrActionable: false,
    incident: makeIncident(
      'CASE-FP-02',
      'Post-campaign volume normalization after Flash Sale',
      'MEDIUM',
      'FALSE_POSITIVE_SEASONAL',
      'Soft Watchlist Check (Z-score -1.6)',
      'Platform Monitoring',
      [],
      {
        volume_drop_pct: 14.2,
        gmv_z_score: -1.6,
        failed_payment_rate_pct: 1.1,
        freshness_lag_hours: 1.1,
        seller_on_time_pct: 92.9,
        seasonal_context: 'post-promotional cooldown',
      }
    ),
  },
  {
    caseId: 'EVAL-FP-03',
    label: 'Brazilian public holiday lighter checkout volume (-17.5%, Z-score -1.9)',
    expectedCategory: 'FALSE_POSITIVE_SEASONAL',
    expectedCriticalOrActionable: false,
    incident: makeIncident(
      'CASE-FP-03',
      'Public holiday checkout slowdown within SLA',
      'MEDIUM',
      'FALSE_POSITIVE_SEASONAL',
      'Soft Watchlist Check (Z-score -1.9)',
      'Platform Monitoring',
      [],
      {
        volume_drop_pct: 17.5,
        gmv_z_score: -1.9,
        failed_payment_rate_pct: 0.8,
        freshness_lag_hours: 1.8,
        seller_on_time_pct: 93.0,
        calendar_event: 'national public holiday',
      }
    ),
  },
  {
    caseId: 'EVAL-FP-04',
    label: 'Minor 1.9% payment retry fluctuation with zero contract failures',
    expectedCategory: 'FALSE_POSITIVE_SEASONAL',
    expectedCriticalOrActionable: false,
    incident: makeIncident(
      'CASE-FP-04',
      'Transient 1.9% card retry fluctuation below 5% threshold',
      'MEDIUM',
      'FALSE_POSITIVE_SEASONAL',
      'Soft Watchlist Check (Z-score -0.7)',
      'Platform Monitoring',
      [],
      {
        volume_drop_pct: 4.1,
        gmv_z_score: -0.7,
        failed_payment_rate_pct: 1.9,
        freshness_lag_hours: 1.0,
        seller_on_time_pct: 93.4,
        seasonal_context: 'benign mid-week payment noise',
      }
    ),
  },
  {
    caseId: 'EVAL-FP-05',
    label: 'End-of-month payroll cycle lull (-11.3% orders, Z-score -1.3, healthy SLA)',
    expectedCategory: 'FALSE_POSITIVE_SEASONAL',
    expectedCriticalOrActionable: false,
    incident: makeIncident(
      'CASE-FP-05',
      'End-of-month pre-payroll consumer demand lull',
      'MEDIUM',
      'FALSE_POSITIVE_SEASONAL',
      'Soft Watchlist Check (Z-score -1.3)',
      'Platform Monitoring',
      [],
      {
        volume_drop_pct: 11.3,
        gmv_z_score: -1.3,
        failed_payment_rate_pct: 1.0,
        freshness_lag_hours: 1.3,
        seller_on_time_pct: 93.1,
        seasonal_context: 'end-of-month payroll cycle',
      }
    ),
  },
];
