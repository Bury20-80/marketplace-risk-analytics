import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateOlistDataset,
  computeSpearmanRho,
  OLIST_HISTORICAL_BENCHMARK,
} from './olistDataset';
import { IdempotentOrderLoader, runDataContracts } from './dataContracts';
import {
  computeRollingZScores,
  computeIqrBounds,
  detectAnomaliesAndIncidents,
} from './anomalyDetector';
import { verifyNumericGrounding } from './numericGrounding';
import { runGroundedTriage } from './triageEngine';
import { runEvalSuite } from './evalRunner';
import { GOLDEN_EVAL_DATASET } from './goldenEvalDataset';

// =========================================================================
// 1. Olist Dataset Grains & Baseline Proportions
// =========================================================================
test('Olist baseline dataset preserves order and seller-order grains with exact GMV reconciliation', () => {
  const ds = generateOlistDataset('BASELINE');

  // int_order_facts = 1 row / order_id
  const uniqueOrderIds = new Set(ds.intOrderFacts.map((r) => r.orderId));
  assert.equal(uniqueOrderIds.size, ds.intOrderFacts.length);

  // int_seller_order_facts = 1 row / (order_id x seller_id)
  const uniqueSellerOrderKeys = new Set(
    ds.intSellerOrderFacts.map((r) => `${r.orderId}::${r.sellerId}`)
  );
  assert.equal(uniqueSellerOrderKeys.size, ds.intSellerOrderFacts.length);

  // Delivered GMV reconciles across grains within rounding tolerance
  const orderGrainGmv = ds.intOrderFacts
    .filter((o) => o.isDeliveredEligible)
    .reduce((s, o) => s + o.orderGmv, 0);
  const sellerOrderGrainGmv = ds.intSellerOrderFacts
    .filter((o) => o.isDeliveredEligible)
    .reduce((s, o) => s + o.sellerOrderGmv, 0);

  assert.ok(
    Math.abs(orderGrainGmv - sellerOrderGrainGmv) < 0.05,
    `GMV drift across grains: ${orderGrainGmv} vs ${sellerOrderGrainGmv}`
  );

  // Baseline Olist calibration checks
  assert.equal(ds.dailySeries.length, 60);
  assert.ok(ds.summary.onTimeRatePct >= 90 && ds.summary.onTimeRatePct <= 96);
  assert.equal(ds.summary.highRiskSellerCount, OLIST_HISTORICAL_BENCHMARK.historicalHighRiskSellers);
  assert.ok(ds.summary.spearmanRho < -0.25, `Expected negative Spearman rho, got ${ds.summary.spearmanRho}`);
});

test('Spearman rank correlation computes exact negative monotonic association', () => {
  const rho = computeSpearmanRho([0.02, 0.08, 0.15, 0.25, 0.42], [4.7, 4.3, 3.8, 3.1, 2.4]);
  assert.equal(rho, -1);
});

// =========================================================================
// 2. Idempotent Loader (0 Duplicates Guarantee)
// =========================================================================
test('IdempotentOrderLoader UPSERT by order_id produces exactly 0 duplicates on re-run', () => {
  const ds = generateOlistDataset('BASELINE');
  const loader = new IdempotentOrderLoader();

  const firstRun = loader.upsertBatch(ds.intOrderFacts);
  assert.equal(firstRun.insertedRows, ds.intOrderFacts.length);
  assert.equal(firstRun.updatedRows, 0);
  assert.equal(firstRun.duplicatesBlocked, 0);
  assert.equal(firstRun.storedUniqueOrders, ds.intOrderFacts.length);

  // Re-running exact same batch updates in-place with 0 new rows and 0 duplicates
  const secondRun = loader.upsertBatch(ds.intOrderFacts);
  assert.equal(secondRun.insertedRows, 0);
  assert.equal(secondRun.updatedRows, ds.intOrderFacts.length);
  assert.equal(secondRun.duplicatesBlocked, 0);
  assert.equal(secondRun.storedUniqueOrders, ds.intOrderFacts.length);
  assert.equal(loader.size(), ds.intOrderFacts.length);
});

// =========================================================================
// 3. All 8 Data Contracts
// =========================================================================
test('All 8 Data Contracts PASS on healthy BASELINE dataset', () => {
  const ds = generateOlistDataset('BASELINE');
  const report = runDataContracts(ds);

  assert.equal(report.totalCount, 8);
  assert.equal(report.passedCount, 8);
  assert.equal(report.failedCount, 0);
  for (const contract of report.contracts) {
    assert.equal(contract.status, 'PASS', `Expected PASS for ${contract.id}`);
    assert.ok(contract.sqlQuery.toUpperCase().includes('SELECT'));
  }
});

test('TIMESTAMP_CORRUPTION scenario triggers delivered_after_created_timestamp contract FAIL on 1,292 rows', () => {
  const ds = generateOlistDataset('TIMESTAMP_CORRUPTION');
  const report = runDataContracts(ds);
  const tsContract = report.contracts.find((c) => c.id === 'delivered_after_created_timestamp');

  assert.ok(tsContract);
  assert.equal(tsContract.status, 'FAIL');
  assert.equal(tsContract.failingRows, 1292);
  assert.equal(ds.summary.valueAtRiskReportedBrl, 177_000);
  assert.equal(ds.summary.valueAtRiskCorrectedBrl, 163_000);
});

test('PAYMENT_GATEWAY_OUTAGE and INGESTION_VOLUME_DROP trigger corresponding Data Contracts', () => {
  const payDs = generateOlistDataset('PAYMENT_GATEWAY_OUTAGE');
  const payReport = runDataContracts(payDs);
  const payContract = payReport.contracts.find((c) => c.id === 'payment_matches_order_total');
  assert.equal(payContract?.status, 'FAIL');
  assert.ok(payDs.summary.failedPaymentRatePct >= 10);

  const volDs = generateOlistDataset('INGESTION_VOLUME_DROP');
  const volReport = runDataContracts(volDs);
  const volContract = volReport.contracts.find((c) => c.id === 'daily_volume_drop_lt_30pct');
  const freshContract = volReport.contracts.find((c) => c.id === 'freshness_under_24h');
  assert.equal(volContract?.status, 'FAIL');
  assert.equal(freshContract?.status, 'FAIL');
  assert.ok(volDs.summary.volumeDropPct > 35);
});

test('Remaining 4 structural Data Contracts catch injected violations (duplicate ID, negative GMV, orphan seller, schema)', () => {
  const ds = generateOlistDataset('BASELINE');
  // Inject 1 duplicate order_id
  ds.intOrderFacts.push({ ...ds.intOrderFacts[0] });
  // Inject 1 negative item GMV
  ds.intSellerOrderFacts[0] = { ...ds.intSellerOrderFacts[0], sellerOrderGmv: -15.5 };
  // Inject 1 orphan seller_id
  ds.intSellerOrderFacts[1] = { ...ds.intSellerOrderFacts[1], sellerId: 'orphan_seller_999' };
  // Inject 1 schema violation
  ds.intOrderFacts[2] = { ...ds.intOrderFacts[2], customerState: 'INVALID' };

  const report = runDataContracts(ds);
  const byId = new Map(report.contracts.map((c) => [c.id, c]));

  assert.equal(byId.get('unique_not_null_order_id')?.status, 'FAIL');
  assert.equal(byId.get('positive_item_gmv')?.status, 'FAIL');
  assert.equal(byId.get('seller_referential_integrity')?.status, 'FAIL');
  assert.equal(byId.get('schema_contract_valid')?.status, 'FAIL');
});

// =========================================================================
// 4. Rolling 14-day Z-Score & Anomaly Detector
// =========================================================================
test('Rolling 14-day Z-score detector catches severe revenue drop (< -2.5) and IQR outlier', () => {
  const series = [
    100, 102, 98, 101, 99, 103, 97, 100, 101, 99, 102, 98, 100, 101,
    100, // normal day
    48,  // severe crash
  ];
  const zScores = computeRollingZScores(series, 14);
  assert.equal(zScores[13].zScore, null);
  assert.ok(zScores[14].zScore !== null && Math.abs(zScores[14].zScore) < 1.0);
  assert.ok(zScores[15].zScore !== null && zScores[15].zScore < -2.5);

  const iqr = computeIqrBounds(series.slice(0, 15));
  assert.ok(48 < iqr.lowerBound);
});

test('Anomaly detector generates structured Incidents for all 4 failure scenarios and 0 for BASELINE', () => {
  const baseDs = generateOlistDataset('BASELINE');
  const baseDet = detectAnomaliesAndIncidents(baseDs, runDataContracts(baseDs));
  assert.equal(baseDet.incidents.length, 0);

  const scenarios = [
    { id: 'TIMESTAMP_CORRUPTION' as const, expectedCat: 'DATA_QUALITY_TIMESTAMP' },
    { id: 'PAYMENT_GATEWAY_OUTAGE' as const, expectedCat: 'PAYMENT_OUTAGE' },
    { id: 'INGESTION_VOLUME_DROP' as const, expectedCat: 'PIPELINE_VOLUME_DROP' },
    { id: 'SELLER_SLA_COLLAPSE' as const, expectedCat: 'SELLER_SLA_RISK' },
  ];

  for (const s of scenarios) {
    const ds = generateOlistDataset(s.id);
    const det = detectAnomaliesAndIncidents(ds, runDataContracts(ds));
    assert.ok(det.incidents.length >= 1, `Expected incident for ${s.id}`);
    assert.ok(
      det.incidents.some((i) => i.category === s.expectedCat),
      `Expected category ${s.expectedCat} for ${s.id}`
    );
  }
});

// =========================================================================
// 5. Numeric Grounding Verifier (Zero Hallucinations Guardrail)
// =========================================================================
test('verifyNumericGrounding passes true SQL metrics (including currency/K/M/% formatting within 0.5%)', () => {
  const allowedMetrics = {
    corrupted_timestamp_rows: 1292,
    reported_var_brl: 177000,
    corrected_var_brl: 163000,
    on_time_rate_pct: 93.15,
    spearman_rho: -0.45,
  };

  const groundedAiText =
    'Detected 1,292 corrupted deliveries inflating VaR from R$163K to R$177K while baseline on-time delivery stays 93.15% (Spearman rho -0.45).';

  const audit = verifyNumericGrounding(groundedAiText, allowedMetrics);
  assert.equal(audit.passed, true);
  assert.equal(audit.hallucinationRate, 0);
  assert.equal(audit.ungroundedNumbers.length, 0);
  assert.equal(audit.verifiedNumbers.length, 5);
});

test('verifyNumericGrounding catches fabricated/hallucinated numbers as passed: false', () => {
  const allowedMetrics = {
    corrupted_timestamp_rows: 1292,
    reported_var_brl: 177000,
    corrected_var_brl: 163000,
  };

  // LLM hallucinates "48.5%" and "R$412K" which do NOT exist in allowedMetrics
  const hallucinatedText =
    'Detected 1,292 corrupted rows impacting 48.5% of orders and creating R$412K in exposure (corrected R$163K).';

  const audit = verifyNumericGrounding(hallucinatedText, allowedMetrics);
  assert.equal(audit.passed, false);
  assert.ok(audit.hallucinationRate > 0);
  assert.equal(audit.ungroundedNumbers.length, 2);
  const rejectedRaw = audit.ungroundedNumbers.map((u) => u.rawToken);
  assert.ok(rejectedRaw.includes('48.5%'));
  assert.ok(rejectedRaw.some((t) => t.includes('412')));
});

// =========================================================================
// 6. Grounded Triage & 25-Case Golden Eval Suite
// =========================================================================
test('25-Case Golden Eval Suite achieves >= 92% accuracy and 0.0% numeric hallucination rate', async () => {
  assert.equal(GOLDEN_EVAL_DATASET.length, 25);

  const report = await runEvalSuite(GOLDEN_EVAL_DATASET, { useLiveLlm: false });
  assert.equal(report.totalCases, 25);
  assert.ok(
    report.classificationAccuracyPct >= 92,
    `Expected accuracy >= 92%, got ${report.classificationAccuracyPct}%`
  );
  assert.equal(report.numericHallucinationRatePct, 0);
  assert.equal(report.groundingPassRatePct, 100);
  assert.ok(report.tokenSavingsFromZScoreGatePct > 90);

  // Verify every FALSE_POSITIVE_SEASONAL case is rejected as non-critical
  const fpResults = report.results.filter(
    (r) => r.expectedCategory === 'FALSE_POSITIVE_SEASONAL'
  );
  assert.equal(fpResults.length, 5);
  for (const r of fpResults) {
    assert.equal(r.predictedCategory, 'FALSE_POSITIVE_SEASONAL');
    assert.equal(r.groundingPassed, true);
  }
});

test('runGroundedTriage produces strictly grounded output for TIMESTAMP_CORRUPTION incident', async () => {
  const ds = generateOlistDataset('TIMESTAMP_CORRUPTION');
  const det = detectAnomaliesAndIncidents(ds, runDataContracts(ds));
  const incident = det.incidents[0];

  const triage = await runGroundedTriage(incident, { useLiveLlm: false });
  assert.equal(triage.category, 'DATA_QUALITY_TIMESTAMP');
  assert.equal(triage.groundingAudit.passed, true);
  assert.equal(triage.groundingAudit.hallucinationRate, 0);
  assert.ok(triage.rootCauseSummary.includes('1292'));
});
