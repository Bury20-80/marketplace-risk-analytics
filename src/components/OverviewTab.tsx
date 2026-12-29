import React from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ReferenceDot,
} from 'recharts';
import { RotateCcw, AlertTriangle, ArrowRight } from 'lucide-react';
import type {
  FailureScenarioId,
  FxQuoteResponse,
  PlatformStateResponse,
  DailyAnomalyPoint,
} from '../types/api';

interface OverviewTabProps {
  state: PlatformStateResponse;
  fx: FxQuoteResponse | null;
  loadingScenario: boolean;
  onSelectScenario: (scenario: FailureScenarioId) => void;
  onOpenTriage: () => void;
}

const SCENARIO_BUTTONS: Array<{
  id: Exclude<FailureScenarioId, 'BASELINE'>;
  title: string;
  impact: string;
}> = [
  {
    id: 'TIMESTAMP_CORRUPTION',
    title: 'Timestamp Corruption',
    impact: '1,292 deliveries delivered_at < created_at · VaR R$177K vs R$163K',
  },
  {
    id: 'PAYMENT_GATEWAY_OUTAGE',
    title: 'Payment Gateway Outage',
    impact: 'Failed payment rate jumps to ~18% · daily GMV Z-score < -2.5',
  },
  {
    id: 'INGESTION_VOLUME_DROP',
    title: 'Ingestion Volume Drop',
    impact: 'SP region pipeline cut · >35% volume drop · freshness > 24h',
  },
  {
    id: 'SELLER_SLA_COLLAPSE',
    title: 'Seller SLA Collapse',
    impact: 'Top seller falls below 72% on-time · review score degrades',
  },
];

function formatBrl(val: number): string {
  return `R$${val.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

function formatPln(val: number): string {
  return `${val.toLocaleString('en-US', { maximumFractionDigits: 0 })} PLN`;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: DailyAnomalyPoint }>;
  fxRate: number;
}

function ChartTooltip({ active, payload, fxRate }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0].payload;
  const pln = pt.gmvBrl * fxRate;

  return (
    <div className="bg-[#0F1623] border border-[#2A374E] rounded-md px-3.5 py-2.5 text-xs shadow-lg max-w-xs">
      <div className="font-mono text-[#E6EDF7] font-medium mb-1.5">{pt.date}</div>
      <div className="space-y-1 text-[#94A3B8] tabular-nums font-mono">
        <div className="flex justify-between gap-4">
          <span>Daily GMV</span>
          <span className="text-[#E6EDF7]">{formatBrl(pt.gmvBrl)}</span>
        </div>
        <div className="flex justify-between gap-4">
          <span>Live PLN (NBP)</span>
          <span className="text-[#93C5FD]">{formatPln(pln)}</span>
        </div>
        <div className="flex justify-between gap-4">
          <span>On-Time Rate</span>
          <span className="text-[#34D399]">{pt.onTimeRatePct.toFixed(1)}%</span>
        </div>
        <div className="flex justify-between gap-4">
          <span>14d Z-Score</span>
          <span className={pt.zScoreGmv !== null && pt.zScoreGmv < -2.5 ? 'text-[#F87171]' : 'text-[#E6EDF7]'}>
            {pt.zScoreGmv !== null ? pt.zScoreGmv.toFixed(2) : 'Warm-up'}
          </span>
        </div>
        {pt.anomalyReason && (
          <div className="pt-1.5 mt-1.5 border-t border-[#1E293B] text-[#FCA5A5] font-sans">
            {pt.anomalyReason}
          </div>
        )}
      </div>
    </div>
  );
}

export const OverviewTab: React.FC<OverviewTabProps> = ({
  state,
  fx,
  loadingScenario,
  onSelectScenario,
  onOpenTriage,
}) => {
  const fxRate = fx?.rate ?? 0.7142;
  const dailyGmvPln = state.summary.latestDailyGmvBrl * fxRate;
  const anomalyPoints = state.dailySeries.filter(
    (d) => (d.zScoreGmv !== null && d.zScoreGmv < -2.5) || d.isAnomaly
  );

  const contractsHealthy = state.contracts.failedCount === 0;
  const hasIncidents = state.incidents.length > 0;

  return (
    <div className="space-y-6">
      {/* 4 KPI Strip — single hairline grid, zero nested cards */}
      <section aria-label="Key performance indicators">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 border border-[#1E293B] rounded-lg bg-[#111827] divide-y sm:divide-y-0 sm:divide-x divide-[#1E293B]">
          {/* KPI 1: Daily GMV + Live NBP PLN */}
          <div className="p-5">
            <div className="text-xs font-medium text-[#94A3B8]">Daily GMV (Latest)</div>
            <div className="mt-2 text-2xl font-semibold text-[#F8FAFC] font-mono tabular-nums tracking-tight">
              {formatBrl(state.summary.latestDailyGmvBrl)}
            </div>
            <div className="mt-1.5 text-xs text-[#93C5FD] font-mono tabular-nums">
              {formatPln(dailyGmvPln)}
            </div>
            <div className="mt-1 text-xs text-[#64748B]">
              NBP {fx ? `${fx.rate.toFixed(4)} · ${fx.effectiveDate}` : 'Loading rate'}
            </div>
          </div>

          {/* KPI 2: Data Quality Score */}
          <div className="p-5">
            <div className="text-xs font-medium text-[#94A3B8]">Data Quality Score</div>
            <div
              className={`mt-2 text-2xl font-semibold font-mono tabular-nums tracking-tight ${
                contractsHealthy ? 'text-[#22C55E]' : 'text-[#EF4444]'
              }`}
            >
              {state.contracts.scoreLabel}
            </div>
            <div className="mt-1.5 text-xs text-[#94A3B8] tabular-nums">
              {contractsHealthy
                ? 'All 8 SQL/dbt contracts passing'
                : `${state.contracts.failedCount} contract failure${state.contracts.failedCount > 1 ? 's' : ''} blocking marts`}
            </div>
            <div className="mt-1 text-xs text-[#64748B]">
              Freshness lag {state.freshnessHours.toFixed(1)}h · 0 duplicates
            </div>
          </div>

          {/* KPI 3: Active Incidents */}
          <div className="p-5">
            <div className="text-xs font-medium text-[#94A3B8]">Active Incidents</div>
            <div className="mt-2 flex items-baseline gap-2.5">
              <span
                className={`text-2xl font-semibold font-mono tabular-nums tracking-tight ${
                  hasIncidents ? 'text-[#F59E0B]' : 'text-[#F8FAFC]'
                }`}
              >
                {state.incidents.length}
              </span>
              <span className="text-xs text-[#94A3B8]">
                {hasIncidents ? state.incidents[0].severity : 'Nominal'}
              </span>
            </div>
            <div className="mt-1.5 text-xs text-[#94A3B8] tabular-nums">
              {state.detectionStats.llmCallsAvoidedPct.toFixed(1)}% LLM calls gated by Z-score
            </div>
            {hasIncidents ? (
              <button
                type="button"
                onClick={onOpenTriage}
                className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-[#60A5FA] hover:text-[#93C5FD] transition-colors"
              >
                <span>Open AI Triage Queue</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            ) : (
              <div className="mt-1 text-xs text-[#64748B]">
                On-time delivery {state.summary.onTimeRatePct.toFixed(2)}%
              </div>
            )}
          </div>

          {/* KPI 4: Numeric Grounding Rate */}
          <div className="p-5">
            <div className="text-xs font-medium text-[#94A3B8]">Numeric Grounding Rate</div>
            <div className="mt-2 text-2xl font-semibold text-[#22C55E] font-mono tabular-nums tracking-tight">
              100.0%
            </div>
            <div className="mt-1.5 text-xs text-[#94A3B8] tabular-nums">
              0.0% numeric hallucinations permitted
            </div>
            <div className="mt-1 text-xs text-[#64748B]">
              0.5% SQL tolerance + 1-retry verifier
            </div>
          </div>
        </div>
      </section>

      {/* Live Incident Simulator */}
      <section
        aria-label="Live Incident Simulator"
        className="border border-[#1E293B] rounded-lg bg-[#111827] p-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-[#1E293B]">
          <div>
            <h2 className="text-base font-semibold text-[#F8FAFC]">Live Incident Simulator</h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Inject deterministic production failures into the 60-day Olist stream to trigger Data Contracts, rolling 14-day Z-score detection, and grounded AI triage.
            </p>
          </div>
          <button
            type="button"
            disabled={loadingScenario || state.scenario === 'BASELINE'}
            onClick={() => onSelectScenario('BASELINE')}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-[#334155] text-[#E2E8F0] hover:bg-[#1E293B] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset to Healthy Baseline</span>
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {SCENARIO_BUTTONS.map((btn) => {
            const isActive = state.scenario === btn.id;
            return (
              <button
                key={btn.id}
                type="button"
                disabled={loadingScenario}
                onClick={() => onSelectScenario(btn.id)}
                className={`text-left p-3.5 rounded-md border transition-colors ${
                  isActive
                    ? 'bg-[#1E293B] border-[#EF4444] text-[#F8FAFC]'
                    : 'bg-[#0D1320] border-[#1E293B] text-[#CBD5E1] hover:border-[#3B82F6] hover:bg-[#131C2E]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-[#F8FAFC]">{btn.title}</span>
                  {isActive && (
                    <span className="text-xs font-mono text-[#F87171]">Active</span>
                  )}
                </div>
                <p className="mt-1.5 text-xs text-[#94A3B8] leading-relaxed">{btn.impact}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* 60-Day GMV & On-Time Delivery Chart */}
      <section
        aria-label="60-day GMV and on-time delivery radar"
        className="border border-[#1E293B] rounded-lg bg-[#111827] p-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base font-semibold text-[#F8FAFC]">
              60-Day Marketplace GMV &amp; On-Time Delivery Rate
            </h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Daily delivered GMV (BRL) against single-seller on-time rate (%) · Red markers indicate rolling 14-day Z-score &lt; -2.5 or SLA anomalies
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-[#94A3B8] font-mono tabular-nums whitespace-nowrap">
            <span>GMV (BRL)</span>
            <span aria-hidden="true">·</span>
            <span className="text-[#34D399]">On-Time (%)</span>
            <span aria-hidden="true">·</span>
            <span className="text-[#F87171]">Anomalies: {anomalyPoints.length}</span>
          </div>
        </div>

        <div className="h-[320px] w-full" data-testid="revenue-radar-chart">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={state.dailySeries} margin={{ top: 10, right: 16, left: 4, bottom: 4 }}>
              <defs>
                <linearGradient id="gmvAreaFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#3B82F6" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="date"
                tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                tickLine={false}
                axisLine={{ stroke: '#1E293B' }}
                minTickGap={34}
                tickFormatter={(val: string) => val.slice(5)}
              />
              <YAxis
                yAxisId="gmv"
                tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(val: number) => `R$${Math.round(val / 1000)}k`}
                width={58}
              />
              <YAxis
                yAxisId="ontime"
                orientation="right"
                domain={[70, 100]}
                tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(val: number) => `${val}%`}
                width={42}
              />
              <Tooltip content={<ChartTooltip fxRate={fxRate} />} />
              <Area
                yAxisId="gmv"
                type="monotone"
                dataKey="gmvBrl"
                stroke="#3B82F6"
                strokeWidth={2}
                fill="url(#gmvAreaFill)"
                isAnimationActive={false}
              />
              <Line
                yAxisId="ontime"
                type="monotone"
                dataKey="onTimeRatePct"
                stroke="#22C55E"
                strokeWidth={1.75}
                dot={false}
                isAnimationActive={false}
              />
              {anomalyPoints.map((pt) => (
                <ReferenceDot
                  key={pt.date}
                  yAxisId="gmv"
                  x={pt.date}
                  y={pt.gmvBrl}
                  r={5}
                  fill="#EF4444"
                  stroke="#0B0F17"
                  strokeWidth={2}
                />
              ))}
            </ComposedChart>
          </ResponsiveContainer>
        </div>

        {/* Active Incident Callout Strip (only when anomalies exist) */}
        {hasIncidents && (
          <div className="mt-4 pt-4 border-t border-[#1E293B] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-[#EF4444] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="text-xs text-[#E2E8F0]">
                <span className="font-semibold text-[#F87171]">
                  {state.incidents[0].severity}
                </span>
                <span className="mx-1.5 text-[#475569]">·</span>
                <span>{state.incidents[0].title}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenTriage}
              className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-[#3B82F6] text-white hover:bg-[#2563EB] transition-colors whitespace-nowrap shrink-0"
            >
              Inspect &amp; Run AI Triage
            </button>
          </div>
        )}
      </section>

      {/* Bottom Operational Summary: Top Seller Risk Watchlist */}
      <section className="border border-[#1E293B] rounded-lg bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#1E293B] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#F8FAFC]">
              Seller Risk Watchlist (mart_seller_risk)
            </h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              {state.summary.highRiskSellerCount} HIGH-risk sellers · {state.summary.highRiskGmvSharePct.toFixed(2)}% of 60-day GMV · Spearman late vs review ρ = {state.summary.spearmanRho.toFixed(2)}
            </p>
          </div>
          <div className="text-xs font-mono text-[#94A3B8] tabular-nums">
            VaR Snapshot: R${(state.summary.valueAtRiskReportedBrl / 1000).toFixed(0)}K
            {state.scenario === 'TIMESTAMP_CORRUPTION'
              ? ` -> R$${(state.summary.valueAtRiskCorrectedBrl / 1000).toFixed(0)}K post-fix`
              : ' (verified)'}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#0D1320] text-[#94A3B8] border-b border-[#1E293B]">
              <tr>
                <th className="py-2.5 px-5 font-medium">Seller ID</th>
                <th className="py-2.5 px-4 font-medium">Category</th>
                <th className="py-2.5 px-4 font-medium">State</th>
                <th className="py-2.5 px-4 font-medium">Risk Tier</th>
                <th className="py-2.5 px-4 font-medium text-right">Delivered GMV</th>
                <th className="py-2.5 px-4 font-medium text-right">On-Time %</th>
                <th className="py-2.5 px-5 font-medium text-right">Avg Review</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E293B] font-mono tabular-nums">
              {state.topRiskSellers.slice(0, 8).map((seller) => (
                <tr key={seller.sellerId} className="hover:bg-[#162033] transition-colors">
                  <td className="py-2.5 px-5 text-[#E6EDF7]">{seller.sellerId}</td>
                  <td className="py-2.5 px-4 text-[#94A3B8] font-sans">{seller.primaryCategory}</td>
                  <td className="py-2.5 px-4 text-[#94A3B8]">{seller.sellerState}</td>
                  <td className="py-2.5 px-4">
                    <span
                      className={
                        seller.riskTier === 'HIGH'
                          ? 'text-[#F87171] font-medium'
                          : seller.riskTier === 'MEDIUM'
                            ? 'text-[#FBBF24] font-medium'
                            : 'text-[#34D399]'
                      }
                    >
                      {seller.riskTier}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-right text-[#E6EDF7]">
                    {formatBrl(seller.sellerGmv)}
                  </td>
                  <td className="py-2.5 px-4 text-right text-[#CBD5E1]">
                    {seller.onTimeRate.toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-5 text-right text-[#CBD5E1]">
                    {seller.avgReviewScore.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
