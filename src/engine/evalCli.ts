// CLI entrypoint for `npm run evals` (also enforced in GitHub Actions CI)

import { runEvalSuite, formatEvalReportMarkdown } from './evalRunner';

async function main(): Promise<void> {
  const useLiveLlm = process.env.EVAL_LIVE_LLM === 'true' && Boolean(process.env.GEMINI_API_KEY);
  const report = await runEvalSuite(undefined, { useLiveLlm });

  const jsonMode = process.argv.includes('--json');
  const log = jsonMode ? console.error : console.log;

  log('\n=== Olist OpsGuard AI — 25-Case Golden Eval Suite ===');
  log(`Run At:                     ${report.runAt}`);
  log(`Mode:                       ${useLiveLlm ? 'Live Gemini + Grounding Guard' : 'Deterministic Verified Engine'}`);
  log(`Classification Accuracy:    ${report.classificationAccuracyPct.toFixed(1)}% (${report.correctClassifications}/${report.totalCases})`);
  log(`Numeric Hallucination Rate: ${report.numericHallucinationRatePct.toFixed(1)}%`);
  log(`Grounding Pass Rate:        ${report.groundingPassRatePct.toFixed(1)}%`);
  log(`p50 / p95 Latency:          ${report.p50LatencyMs}ms / ${report.p95LatencyMs}ms`);
  log(`Est. Cost / 1,000 Alerts:   $${report.estimatedCostPer1000AlertsUsd.toFixed(2)}`);
  log(`Z-Score Gate Token Savings: ${report.tokenSavingsFromZScoreGatePct.toFixed(1)}% (${report.naiveLlmCallsPer60Days} -> ${report.gatedLlmCallsPer60Days} calls)\n`);

  if (process.argv.includes('--markdown')) {
    console.log(formatEvalReportMarkdown(report));
  } else if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
  }

  // Hard CI assertions
  if (report.numericHallucinationRatePct !== 0) {
    console.error(`CI GATE FAILED: numericHallucinationRatePct = ${report.numericHallucinationRatePct}% (must be 0.0%)`);
    process.exit(1);
  }
  if (report.classificationAccuracyPct < 90) {
    console.error(`CI GATE FAILED: classificationAccuracyPct = ${report.classificationAccuracyPct}% (must be >= 90%)`);
    process.exit(1);
  }

  log('CI EVAL GATES: 100% PASS (hallucination == 0.0%, accuracy >= 90%)');
}

main().catch((err) => {
  console.error('Eval runner failed:', err);
  process.exit(1);
});
