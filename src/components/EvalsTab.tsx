import React from 'react';
import { Play, Download } from 'lucide-react';
import type { EvalSuiteReport } from '../types/api';
import { formatEvalReportMarkdown } from '../engine/evalRunner';

interface EvalsTabProps {
  report: EvalSuiteReport | null;
  running: boolean;
  onRunEvals: () => void;
}

function downloadBlob(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const EvalsTab: React.FC<EvalsTabProps> = ({ report, running, onRunEvals }) => {
  const handleExportMarkdown = () => {
    if (!report) return;
    downloadBlob(
      formatEvalReportMarkdown(report),
      'olist-opsguard-eval-report.md',
      'text/markdown;charset=utf-8'
    );
  };

  const handleExportJson = () => {
    if (!report) return;
    downloadBlob(
      JSON.stringify(report, null, 2),
      'olist-opsguard-eval-report.json',
      'application/json;charset=utf-8'
    );
  };

  return (
    <div className="space-y-6">
      {/* Control Bar */}
      <section className="border border-[#1E293B] rounded-lg bg-[#111827] p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-[#F8FAFC]">
            25-Case Golden Evaluation Suite &amp; Observability
          </h2>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Tests 5 Olist incident classes × 5 realistic cases (including 5 seasonal false positives that must be rejected) with strict Numeric Grounding verification.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={running}
            onClick={onRunEvals}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#3B82F6] text-white hover:bg-[#2563EB] disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{running ? 'Running 25 Cases...' : 'Run 25-Case Eval Suite'}</span>
          </button>

          <button
            type="button"
            disabled={!report}
            onClick={handleExportMarkdown}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#334155] text-[#CBD5E1] hover:bg-[#1E293B] disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Export Markdown</span>
          </button>

          <button
            type="button"
            disabled={!report}
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#334155] text-[#CBD5E1] hover:bg-[#1E293B] disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Export JSON</span>
          </button>
        </div>
      </section>

      {/* 4 Production Eval Metric Tiles */}
      <section aria-label="Evaluation metrics">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 border border-[#1E293B] rounded-lg bg-[#111827] divide-y sm:divide-y-0 sm:divide-x divide-[#1E293B]">
          <div className="p-5">
            <div className="text-xs font-medium text-[#94A3B8]">Classification Accuracy</div>
            <div className="mt-2 text-2xl font-semibold text-[#22C55E] font-mono tabular-nums">
              {report ? `${report.classificationAccuracyPct.toFixed(1)}%` : '—'}
            </div>
            <div className="mt-1.5 text-xs text-[#94A3B8] tabular-nums">
              {report
                ? `${report.correctClassifications}/${report.totalCases} cases matched · Target >= 92%`
                : 'Click Run 25-Case Eval Suite'}
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-[#94A3B8]">Numeric Hallucination Rate</div>
            <div className="mt-2 text-2xl font-semibold text-[#22C55E] font-mono tabular-nums">
              {report ? `${report.numericHallucinationRatePct.toFixed(1)}%` : '—'}
            </div>
            <div className="mt-1.5 text-xs text-[#94A3B8] tabular-nums">
              {report
                ? `${report.groundingPassRatePct.toFixed(0)}% grounding pass · Hard CI gate: 0.0%`
                : 'Verified against SQL snapshot'}
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-[#94A3B8]">p95 Triage Latency</div>
            <div className="mt-2 text-2xl font-semibold text-[#F8FAFC] font-mono tabular-nums">
              {report ? `${report.p95LatencyMs.toFixed(1)} ms` : '—'}
            </div>
            <div className="mt-1.5 text-xs text-[#94A3B8] tabular-nums">
              {report ? `p50 median: ${report.p50LatencyMs.toFixed(1)} ms` : 'End-to-end triage + verify'}
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-[#94A3B8]">Est. Cost / 1,000 Alerts</div>
            <div className="mt-2 text-2xl font-semibold text-[#93C5FD] font-mono tabular-nums">
              {report ? `$${report.estimatedCostPer1000AlertsUsd.toFixed(2)}` : '—'}
            </div>
            <div className="mt-1.5 text-xs text-[#94A3B8] tabular-nums">
              {report
                ? `${report.tokenSavingsFromZScoreGatePct.toFixed(1)}% fewer LLM calls via Z-score gate`
                : 'Statistical gate before LLM'}
            </div>
          </div>
        </div>
      </section>

      {/* Category Breakdown + Full 25-Case Table */}
      {report && (
        <>
          <section className="border border-[#1E293B] rounded-lg bg-[#111827] p-5">
            <h3 className="text-sm font-semibold text-[#F8FAFC] mb-3">
              Category Precision Breakdown (5 × 5 Balanced Suite)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {Object.entries(report.categoryBreakdown).map(([cat, stats]) => (
                <div
                  key={cat}
                  className="p-3 rounded-md bg-[#0D1320] border border-[#1E293B] font-mono tabular-nums"
                >
                  <div className="text-[11px] text-[#94A3B8] truncate">{cat}</div>
                  <div className="mt-1 text-base font-semibold text-[#22C55E]">
                    {stats.accuracyPct.toFixed(0)}%
                  </div>
                  <div className="text-[11px] text-[#64748B]">
                    {stats.correct}/{stats.total} passed
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="border border-[#1E293B] rounded-lg bg-[#111827] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#1E293B] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#F8FAFC]">
                Per-Case Evaluation Matrix ({report.totalCases} Cases)
              </h3>
              <span className="text-xs font-mono text-[#64748B]">
                Run: {report.runAt.replace('T', ' ').slice(0, 19)} UTC
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#0D1320] text-[#94A3B8] border-b border-[#1E293B]">
                  <tr>
                    <th className="py-2.5 px-5 font-medium">Case ID</th>
                    <th className="py-2.5 px-4 font-medium">Scenario</th>
                    <th className="py-2.5 px-4 font-medium">Expected</th>
                    <th className="py-2.5 px-4 font-medium">Predicted</th>
                    <th className="py-2.5 px-4 font-medium">Grounding</th>
                    <th className="py-2.5 px-4 font-medium text-right">Verified #s</th>
                    <th className="py-2.5 px-5 font-medium text-right">Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E293B] font-mono tabular-nums">
                  {report.results.map((r) => (
                    <tr key={r.caseId} className="hover:bg-[#162033]">
                      <td className="py-2.5 px-5 text-[#E6EDF7] whitespace-nowrap">{r.caseId}</td>
                      <td className="py-2.5 px-4 text-[#CBD5E1] font-sans max-w-md">{r.label}</td>
                      <td className="py-2.5 px-4 text-[#94A3B8] whitespace-nowrap">
                        {r.expectedCategory}
                      </td>
                      <td
                        className={`py-2.5 px-4 whitespace-nowrap ${
                          r.classificationCorrect ? 'text-[#22C55E]' : 'text-[#EF4444]'
                        }`}
                      >
                        {r.predictedCategory}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={
                            r.groundingPassed
                              ? 'text-[#22C55E] font-medium'
                              : 'text-[#EF4444] font-semibold'
                          }
                        >
                          {r.groundingPassed ? 'PASS (0.0%)' : 'FAIL'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right text-[#CBD5E1]">
                        {r.verifiedNumbersCount}
                      </td>
                      <td className="py-2.5 px-5 text-right text-[#94A3B8]">{r.latencyMs}ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
};
