import React, { useState } from 'react';
import {
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Copy,
  Check,
  Sparkles,
} from 'lucide-react';
import type {
  FailureScenarioId,
  HitlAuditRecord,
  Incident,
  TriageResult,
} from '../types/api';

interface TriageHitlTabProps {
  incidents: Incident[];
  auditLog: HitlAuditRecord[];
  onInjectScenario: (scenario: FailureScenarioId) => void;
  onRecordDecision: (
    incident: Incident,
    decision: 'APPROVE_DISPATCH' | 'MARK_FALSE_POSITIVE',
    note: string
  ) => Promise<void>;
}

type SeverityFilter = 'ALL' | 'CRITICAL' | 'HIGH' | 'MEDIUM';

export const TriageHitlTab: React.FC<TriageHitlTabProps> = ({
  incidents,
  auditLog,
  onInjectScenario,
  onRecordDecision,
}) => {
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('ALL');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [triageByIncident, setTriageByIncident] = useState<Record<string, TriageResult>>({});
  const [runningTriage, setRunningTriage] = useState(false);
  const [triageError, setTriageError] = useState<string | null>(null);
  const [operatorNote, setOperatorNote] = useState('');
  const [submittingDecision, setSubmittingDecision] = useState(false);
  const [copiedAlert, setCopiedAlert] = useState(false);

  const filteredIncidents =
    severityFilter === 'ALL'
      ? incidents
      : incidents.filter((i) => i.severity === severityFilter);

  const activeIncident =
    filteredIncidents.find((i) => i.id === selectedId) ?? filteredIncidents[0] ?? null;

  const activeTriage = activeIncident ? triageByIncident[activeIncident.id] ?? null : null;

  const handleRunTriage = async (incident: Incident) => {
    setRunningTriage(true);
    setTriageError(null);
    try {
      const res = await fetch('/api/triage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ incident }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error ?? `HTTP ${res.status}`);
      }
      const data = (await res.json()) as TriageResult;
      setTriageByIncident((prev) => ({ ...prev, [incident.id]: data }));
    } catch (err) {
      setTriageError(err instanceof Error ? err.message : 'Failed to run AI triage');
    } finally {
      setRunningTriage(false);
    }
  };

  const handleDecision = async (decision: 'APPROVE_DISPATCH' | 'MARK_FALSE_POSITIVE') => {
    if (!activeIncident) return;
    setSubmittingDecision(true);
    try {
      await onRecordDecision(activeIncident, decision, operatorNote);
      setOperatorNote('');
    } finally {
      setSubmittingDecision(false);
    }
  };

  const handleCopyAlert = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAlert(true);
      setTimeout(() => setCopiedAlert(false), 1800);
    } catch {
      // Clipboard unavailable in headless mode
    }
  };

  return (
    <div className="space-y-6">
      {/* Severity Filter + Active Queue */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Incident Queue */}
        <div className="xl:col-span-5 border border-[#1E293B] rounded-lg bg-[#111827] overflow-hidden">
          <div className="p-4 border-b border-[#1E293B] flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#F8FAFC]">Detected Incident Queue</h2>
              <span className="text-xs font-mono text-[#94A3B8] tabular-nums">
                {filteredIncidents.length} active
              </span>
            </div>

            <div
              className="inline-flex items-center gap-1 p-1 rounded-md bg-[#0B0F17] border border-[#1E293B] self-start"
              role="group"
              aria-label="Filter incidents by severity"
            >
              {(['ALL', 'CRITICAL', 'HIGH', 'MEDIUM'] as const).map((sev) => (
                <button
                  key={sev}
                  type="button"
                  onClick={() => setSeverityFilter(sev)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    severityFilter === sev
                      ? 'bg-[#1E293B] text-[#F8FAFC]'
                      : 'text-[#94A3B8] hover:text-[#E2E8F0]'
                  }`}
                >
                  {sev === 'ALL' ? 'All' : sev}
                </button>
              ))}
            </div>
          </div>

          {filteredIncidents.length === 0 ? (
            <div className="p-6 text-center space-y-3">
              <div className="text-sm font-medium text-[#E6EDF7]">
                Zero active incidents in current baseline
              </div>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                All 8 SQL data contracts and rolling 14-day Z-score checks are passing. Inject a production failure to test Grounded AI Triage and HITL approval.
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onInjectScenario('TIMESTAMP_CORRUPTION')}
                  className="px-3 py-1.5 text-xs font-medium rounded-md bg-[#1E293B] text-[#E2E8F0] hover:bg-[#293548] transition-colors"
                >
                  Inject Timestamp Corruption
                </button>
                <button
                  type="button"
                  onClick={() => onInjectScenario('PAYMENT_GATEWAY_OUTAGE')}
                  className="px-3 py-1.5 text-xs font-medium rounded-md bg-[#1E293B] text-[#E2E8F0] hover:bg-[#293548] transition-colors"
                >
                  Inject Payment Outage
                </button>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-[#1E293B]">
              {filteredIncidents.map((inc) => {
                const isSelected = activeIncident?.id === inc.id;
                return (
                  <button
                    key={inc.id}
                    type="button"
                    onClick={() => setSelectedId(inc.id)}
                    className={`w-full text-left p-4 transition-colors ${
                      isSelected ? 'bg-[#172136]' : 'hover:bg-[#141D2F]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-mono">
                      <span
                        className={
                          inc.severity === 'CRITICAL'
                            ? 'text-[#EF4444] font-semibold'
                            : inc.severity === 'HIGH'
                              ? 'text-[#F59E0B] font-semibold'
                              : 'text-[#60A5FA]'
                        }
                      >
                        {inc.severity}
                      </span>
                      <span className="text-[#64748B]">{inc.id}</span>
                    </div>
                    <div className="mt-1.5 text-sm font-medium text-[#F8FAFC] leading-snug">
                      {inc.title}
                    </div>
                    <div className="mt-1.5 text-xs text-[#94A3B8]">
                      {inc.detectionMethod} · {inc.affectedLayer}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Grounded AI Triage + Numeric Grounding Audit + HITL Controls */}
        <div className="xl:col-span-7 border border-[#1E293B] rounded-lg bg-[#111827] p-5 space-y-5">
          {!activeIncident ? (
            <div className="py-10 text-center text-xs text-[#94A3B8]">
              Select an active incident from the queue to inspect its SQL metrics snapshot and run Grounded AI Triage.
            </div>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 pb-4 border-b border-[#1E293B]">
                <div>
                  <div className="text-xs font-mono text-[#94A3B8]">
                    {activeIncident.id} · {activeIncident.category}
                  </div>
                  <h3 className="mt-1 text-base font-semibold text-[#F8FAFC]">
                    {activeIncident.title}
                  </h3>
                </div>
                <button
                  type="button"
                  disabled={runningTriage}
                  onClick={() => handleRunTriage(activeIncident)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#3B82F6] text-white hover:bg-[#2563EB] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{runningTriage ? 'Running Triage...' : 'Run Grounded AI Triage'}</span>
                </button>
              </div>

              {/* Verified SQL Metrics Snapshot */}
              <div>
                <div className="text-xs font-medium text-[#94A3B8] mb-2">
                  Verified SQL Metrics Snapshot (Allowed Grounding Source)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {Object.entries(activeIncident.sqlMetricsSnapshot).map(([k, v]) => (
                    <div
                      key={k}
                      className="px-3 py-2 rounded-md bg-[#0D1320] border border-[#1E293B]"
                    >
                      <div className="text-[11px] font-mono text-[#64748B] truncate">{k}</div>
                      <div className="text-xs font-mono text-[#E6EDF7] tabular-nums mt-0.5">
                        {String(v)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {triageError && (
                <div className="p-3 rounded-md border border-[#7F1D1D] bg-[#450A0A]/40 text-xs text-[#FCA5A5]">
                  {triageError}
                </div>
              )}

              {activeTriage && (
                <div className="space-y-4 pt-2 border-t border-[#1E293B]">
                  {/* Diagnosis & Action */}
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-[#94A3B8]">
                      <span>
                        Predicted: <strong className="text-[#F8FAFC]">{activeTriage.category}</strong> ·{' '}
                        Severity: <strong className="text-[#F87171]">{activeTriage.severity}</strong>
                      </span>
                      <span className="tabular-nums">
                        {activeTriage.engineMode} · {activeTriage.latencyMs}ms · $
                        {activeTriage.estimatedCostUsd.toFixed(5)}
                      </span>
                    </div>

                    <div className="p-3.5 rounded-md bg-[#0D1320] border border-[#1E293B] space-y-2">
                      <div className="text-xs font-medium text-[#94A3B8]">Root Cause Summary</div>
                      <p className="text-sm text-[#E6EDF7] leading-relaxed">
                        {activeTriage.rootCauseSummary}
                      </p>
                    </div>

                    <div className="p-3.5 rounded-md bg-[#0D1320] border border-[#1E293B] space-y-2">
                      <div className="text-xs font-medium text-[#94A3B8]">Recommended Action</div>
                      <p className="text-sm text-[#CBD5E1] leading-relaxed">
                        {activeTriage.recommendedAction}
                      </p>
                    </div>

                    {/* Ready-to-dispatch Alert Draft */}
                    <div className="p-3.5 rounded-md bg-[#0D1320] border border-[#1E293B] space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-[#94A3B8]">
                          Draft Alert Message (Slack / Email)
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyAlert(activeTriage.draftAlertMessage)}
                          className="inline-flex items-center gap-1 text-xs text-[#60A5FA] hover:text-[#93C5FD]"
                        >
                          {copiedAlert ? (
                            <>
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="text-xs font-mono text-[#CBD5E1] whitespace-pre-wrap leading-relaxed">
                        {activeTriage.draftAlertMessage}
                      </pre>
                    </div>
                  </div>

                  {/* Dedicated Numeric Grounding Check Panel */}
                  <div
                    className="p-4 rounded-md bg-[#0B1220] border border-[#1E3A5F]"
                    data-testid="numeric-grounding-panel"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-[#1E293B]">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-[#22C55E]" aria-hidden="true" />
                        <h4 className="text-sm font-semibold text-[#F8FAFC]">
                          Numeric Grounding Check
                        </h4>
                      </div>
                      <div className="text-xs font-mono tabular-nums">
                        <span
                          className={
                            activeTriage.groundingAudit.passed
                              ? 'text-[#22C55E] font-semibold'
                              : 'text-[#EF4444] font-semibold'
                          }
                        >
                          {activeTriage.groundingAudit.passed ? 'PASS' : 'FAIL'}
                        </span>
                        <span className="mx-2 text-[#475569]">·</span>
                        <span className="text-[#94A3B8]">
                          Hallucination rate: {activeTriage.groundingAudit.hallucinationRate.toFixed(1)}%
                        </span>
                        <span className="mx-2 text-[#475569]">·</span>
                        <span className="text-[#94A3B8]">
                          {activeTriage.groundingAudit.verifiedNumbers.length}/
                          {activeTriage.groundingAudit.totalNumbersChecked} verified
                        </span>
                      </div>
                    </div>

                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full text-left text-xs font-mono tabular-nums">
                        <thead className="text-[#64748B] border-b border-[#1E293B]">
                          <tr>
                            <th className="py-1.5 pr-3 font-medium">AI Token</th>
                            <th className="py-1.5 px-3 font-medium">Matched SQL Metric</th>
                            <th className="py-1.5 px-3 font-medium text-right">SQL Value</th>
                            <th className="py-1.5 pl-3 font-medium text-right">Audit Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1E293B]">
                          {[
                            ...activeTriage.groundingAudit.verifiedNumbers,
                            ...activeTriage.groundingAudit.ungroundedNumbers,
                          ].map((entry, idx) => (
                            <tr key={`${entry.rawToken}-${idx}`}>
                              <td className="py-1.5 pr-3 text-[#E6EDF7]">{entry.rawToken}</td>
                              <td className="py-1.5 px-3 text-[#94A3B8]">
                                {entry.matchedMetricKey ?? 'Unmatched'}
                              </td>
                              <td className="py-1.5 px-3 text-right text-[#CBD5E1]">
                                {entry.matchedMetricValue !== null
                                  ? String(entry.matchedMetricValue)
                                  : '—'}
                              </td>
                              <td className="py-1.5 pl-3 text-right">
                                <span
                                  className={
                                    entry.status === 'VERIFIED'
                                      ? 'text-[#22C55E] font-medium'
                                      : 'text-[#EF4444] font-semibold'
                                  }
                                >
                                  {entry.status}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* HITL Approval Gate */}
              <div className="pt-4 border-t border-[#1E293B] space-y-3">
                <label htmlFor="hitl-note" className="block text-xs font-medium text-[#94A3B8]">
                  Human-in-the-Loop Operator Note (optional)
                </label>
                <input
                  id="hitl-note"
                  type="text"
                  value={operatorNote}
                  onChange={(e) => setOperatorNote(e.target.value)}
                  placeholder="Add verification rationale before dispatching alert..."
                  className="w-full px-3 py-2 text-xs rounded-md bg-[#0B0F17] border border-[#1E293B] text-[#E6EDF7] placeholder-[#475569] focus:outline-none focus:border-[#3B82F6]"
                />
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={submittingDecision}
                    onClick={() => handleDecision('APPROVE_DISPATCH')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#16A34A] text-white hover:bg-[#15803D] disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Approve &amp; Dispatch</span>
                  </button>
                  <button
                    type="button"
                    disabled={submittingDecision}
                    onClick={() => handleDecision('MARK_FALSE_POSITIVE')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md border border-[#334155] text-[#CBD5E1] hover:bg-[#1E293B] disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Mark False Positive</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Persisted HITL Audit Log */}
      <section className="border border-[#1E293B] rounded-lg bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#1E293B] flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#F8FAFC]">HITL Decision Audit Log</h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Immutable decision trail persisted via POST /api/incidents/:id/decision and GET /api/audit-log.
            </p>
          </div>
          <span className="text-xs font-mono text-[#94A3B8] tabular-nums">
            {auditLog.length} recorded
          </span>
        </div>

        {auditLog.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-[#64748B]">
            No HITL decisions logged yet. Approve or dismiss an incident above to record the first audit entry.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0D1320] text-[#94A3B8] border-b border-[#1E293B]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Timestamp</th>
                  <th className="py-2.5 px-4 font-medium">Incident ID</th>
                  <th className="py-2.5 px-4 font-medium">Decision</th>
                  <th className="py-2.5 px-4 font-medium">Operator</th>
                  <th className="py-2.5 px-5 font-medium">Rationale</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E293B]">
                {auditLog.map((row) => (
                  <tr key={row.auditId} className="hover:bg-[#162033]">
                    <td className="py-2.5 px-5 font-mono text-[#94A3B8] whitespace-nowrap tabular-nums">
                      {row.decidedAt.replace('T', ' ').slice(0, 19)}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[#E6EDF7] whitespace-nowrap">
                      {row.incidentId}
                    </td>
                    <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                      <span
                        className={
                          row.decision === 'APPROVE_DISPATCH'
                            ? 'text-[#22C55E] font-medium'
                            : 'text-[#F59E0B] font-medium'
                        }
                      >
                        {row.decision}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-[#CBD5E1] whitespace-nowrap">{row.operator}</td>
                    <td className="py-2.5 px-5 text-[#94A3B8]">{row.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
