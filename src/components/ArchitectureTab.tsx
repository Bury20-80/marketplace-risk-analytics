import React from 'react';
import { ArrowRight } from 'lucide-react';
import type { OlistBaselineBenchmark } from '../types/api';

interface ArchitectureTabProps {
  benchmark: OlistBaselineBenchmark;
}

const FLOW_STAGES = [
  {
    step: '01',
    title: 'Olist + Live NBP API',
    detail: '99,441 historical baseline + 60-day live stream + NBP Table A BRL/PLN FX feed',
  },
  {
    step: '02',
    title: 'Idempotent Ingestion',
    detail: 'Deterministic UPSERT keyed by order_id guaranteeing 0 duplicate records on replay',
  },
  {
    step: '03',
    title: 'dbt Models & 8 Contracts',
    detail: 'Dual grains (int_order_facts & int_seller_order_facts) gated by 8 SQL tests',
  },
  {
    step: '04',
    title: 'Rolling Z-Score Gate',
    detail: '14-day Z-score < -2.5, IQR outlier bounds, and SLA rules filter 97.5% of noise',
  },
  {
    step: '05',
    title: 'Grounded AI + Verifier',
    detail: 'Gemini Structured Outputs audited token-by-token (0.5% tolerance) + retry fallback',
  },
  {
    step: '06',
    title: 'HITL Queue & 25 Evals',
    detail: 'Operator approval log + automated 25-case CI evaluation gate (0.0% hallucinations)',
  },
];

const TRADE_OFFS = [
  {
    number: '01.',
    title: 'Deterministic Statistics Before LLM Invocation',
    decision: 'Run rolling 14-day Z-score (< -2.5), IQR bounds, SLA thresholds, and 8 SQL Data Contracts before calling Gemini.',
    rationale:
      'Sending raw daily telemetry directly to an LLM causes alert fatigue, unpredictable spend, and false alarms on weekend seasonality. Gating with classical statistics cuts LLM invocations by 97.5% (480 checks -> 12 anomalies) and keeps triage cost near $0.42 per 1,000 alerts.',
  },
  {
    number: '02.',
    title: 'Hard Numeric Grounding Verifier (Zero Hallucinations)',
    decision: 'Parse every currency value, percentage, and count from AI output and verify each against SQL mart snapshots within 0.5% tolerance.',
    rationale:
      'Prompt instructions alone do not eliminate numeric drift in production incident reports (for example, conflating R$177K pre-fix VaR with R$163K corrected VaR). A deterministic post-check with 1 automatic retry and verified template fallback guarantees 0.0% ungrounded numbers reach on-call channels.',
  },
  {
    number: '03.',
    title: 'DuckDB + dbt Instead of Apache Spark',
    decision: 'Execute analytical staging, intermediate, and mart models locally and in GitHub Actions via dbt-duckdb with PostgreSQL-compatible SQL.',
    rationale:
      'At Olist scale (99,441 orders / 3,095 sellers, scaling cleanly up to tens of millions of rows), Spark adds JVM startup latency, cluster ops, and CI friction with zero throughput advantage. DuckDB + dbt builds the entire DAG and 8 data contracts in under 3 seconds in CI with zero external infrastructure.',
  },
];

export const ArchitectureTab: React.FC<ArchitectureTabProps> = ({ benchmark }) => {
  const olistMetrics = [
    {
      metric: 'Delivered-Order GMV (Baseline Olist)',
      value: `R$${(benchmark.historicalDeliveredGmvBrl / 1_000_000).toFixed(2)}M`,
      note: 'Reconciles exactly across order, seller-order, seller, and category grains',
    },
    {
      metric: 'Seller Population',
      value: benchmark.historicalSellerPopulation.toLocaleString(),
      note: '551 sellers (17.8%) generate 80% of delivered GMV (Pareto concentration)',
    },
    {
      metric: 'HIGH-Risk Sellers & GMV Exposure',
      value: `${benchmark.historicalHighRiskSellers} sellers · R$${(benchmark.historicalHighRiskGmvBrl / 1000).toFixed(2)}K (${benchmark.historicalHighRiskGmvSharePct.toFixed(2)}%)`,
      note: 'MEDIUM tier holds 20.15% GMV (R$3.11M) and requires parallel operational monitoring',
    },
    {
      metric: 'Single-Seller On-Time Delivery Rate',
      value: `${benchmark.historicalOnTimeRatePct.toFixed(2)}%`,
      note: 'Computed strictly on one-seller delivered orders to prevent ambiguous attribution',
    },
    {
      metric: 'Spearman Correlation (Late Rate vs Review Score)',
      value: `ρ = ${benchmark.historicalSpearmanRho.toFixed(2)} (p < 0.001)`,
      note: 'Computed via SciPy across 1,214 eligible sellers (>= 10 quality orders)',
    },
    {
      metric: 'Timestamp Bug VaR Correction',
      value: `R$${(benchmark.historicalVarBeforeFixBrl / 1000).toFixed(0)}K -> R$${(benchmark.historicalVarAfterFixBrl / 1000).toFixed(0)}K`,
      note: `${benchmark.historicalCorruptedDeliveries.toLocaleString()} deliveries with delivered_at < created_at caught by Data Contract`,
    },
    {
      metric: 'Highest HIGH-Risk Product Category',
      value: `${benchmark.topRiskCategory} (${benchmark.topRiskCategoryHighSharePct.toFixed(2)}% HIGH-risk GMV)`,
      note: 'Calculated directly at order-item grain (product -> actual seller -> risk tier)',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Architecture Flow Diagram */}
      <section className="border border-[#1E293B] rounded-lg bg-[#111827] p-5">
        <div className="mb-4">
          <h2 className="text-base font-semibold text-[#F8FAFC]">
            End-to-End Platform Architecture
          </h2>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Deterministic data engineering backbone paired with strictly bounded, numerically verified AI triage.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-3">
          {FLOW_STAGES.map((stage, idx) => (
            <div key={stage.step} className="flex items-stretch gap-2">
              <div className="flex-1 p-3.5 rounded-md bg-[#0D1320] border border-[#1E293B]">
                <div className="text-[11px] font-mono text-[#60A5FA]">Stage {stage.step}</div>
                <div className="mt-1 text-sm font-semibold text-[#F8FAFC] leading-snug">
                  {stage.title}
                </div>
                <p className="mt-2 text-xs text-[#94A3B8] leading-relaxed">{stage.detail}</p>
              </div>
              {idx < FLOW_STAGES.length - 1 && (
                <div className="hidden xl:flex items-center text-[#334155]" aria-hidden="true">
                  <ArrowRight className="w-3.5 h-3.5" />
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* 3 Engineering Trade-offs */}
      <section className="border border-[#1E293B] rounded-lg bg-[#111827] p-5">
        <h2 className="text-base font-semibold text-[#F8FAFC]">
          Key Engineering Decisions &amp; Trade-offs
        </h2>
        <div className="mt-4 grid grid-cols-1 lg:grid-cols-3 gap-4">
          {TRADE_OFFS.map((item) => (
            <article
              key={item.number}
              className="p-4 rounded-md bg-[#0D1320] border border-[#1E293B] space-y-2.5"
            >
              <h3 className="text-sm font-semibold text-[#F8FAFC]">
                {item.number} {item.title}
              </h3>
              <p className="text-xs font-medium text-[#93C5FD] leading-relaxed">{item.decision}</p>
              <p className="text-xs text-[#94A3B8] leading-relaxed">{item.rationale}</p>
            </article>
          ))}
        </div>
      </section>

      {/* Original Olist Marketplace Risk Analytics Benchmark Table */}
      <section className="border border-[#1E293B] rounded-lg bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#1E293B]">
          <h2 className="text-base font-semibold text-[#F8FAFC]">
            Original Olist Marketplace Risk Analytics Benchmarks
          </h2>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Preserved baseline results from sql/ models, Power BI marts, and scripts/seller_correlation.py (Sep 2016 – Oct 2018).
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#0D1320] text-[#94A3B8] border-b border-[#1E293B]">
              <tr>
                <th className="py-2.5 px-5 font-medium">Analytical Metric</th>
                <th className="py-2.5 px-4 font-medium">Verified Result</th>
                <th className="py-2.5 px-5 font-medium">Methodology &amp; Grain Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E293B]">
              {olistMetrics.map((row) => (
                <tr key={row.metric} className="hover:bg-[#162033]">
                  <td className="py-3 px-5 text-[#E6EDF7] font-medium">{row.metric}</td>
                  <td className="py-3 px-4 font-mono text-[#93C5FD] tabular-nums whitespace-nowrap">
                    {row.value}
                  </td>
                  <td className="py-3 px-5 text-[#94A3B8]">{row.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
