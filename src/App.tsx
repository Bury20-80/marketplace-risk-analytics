import React, { useEffect, useState, useCallback } from 'react';
import {
  Activity,
  Database,
  ShieldAlert,
  Gauge,
  Layers,
  Menu,
  X,
  RotateCcw,
} from 'lucide-react';
import type {
  ActiveTabId,
  EvalSuiteReport,
  FailureScenarioId,
  FxQuoteResponse,
  HitlAuditRecord,
  IdempotentLoadResult,
  Incident,
  PlatformStateResponse,
} from './types/api';
import { OverviewTab } from './components/OverviewTab';
import { DataContractsTab } from './components/DataContractsTab';
import { TriageHitlTab } from './components/TriageHitlTab';
import { EvalsTab } from './components/EvalsTab';
import { ArchitectureTab } from './components/ArchitectureTab';

const NAV_ITEMS: Array<{
  id: ActiveTabId;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Overview & Revenue Radar', shortLabel: 'Overview', icon: Activity },
  { id: 'contracts', label: 'Data Contracts (SQL / dbt)', shortLabel: 'Data Contracts', icon: Database },
  { id: 'triage', label: 'AI Triage & HITL Queue', shortLabel: 'AI Triage', icon: ShieldAlert },
  { id: 'evals', label: 'LLM Evals & Observability', shortLabel: 'LLM Evals', icon: Gauge },
  { id: 'architecture', label: 'Architecture & Trade-offs', shortLabel: 'Architecture', icon: Layers },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTabId>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [scenario, setScenario] = useState<FailureScenarioId>('BASELINE');
  const [state, setState] = useState<PlatformStateResponse | null>(null);
  const [fx, setFx] = useState<FxQuoteResponse | null>(null);
  const [pipelineResult, setPipelineResult] = useState<IdempotentLoadResult | null>(null);
  const [auditLog, setAuditLog] = useState<HitlAuditRecord[]>([]);
  const [evalReport, setEvalReport] = useState<EvalSuiteReport | null>(null);

  const [loadingState, setLoadingState] = useState(true);
  const [runningPipeline, setRunningPipeline] = useState(false);
  const [runningEvals, setRunningEvals] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchPlatformState = useCallback(async (targetScenario: FailureScenarioId) => {
    setLoadingState(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/state?scenario=${encodeURIComponent(targetScenario)}`);
      if (!res.ok) throw new Error(`Failed to load state (${res.status})`);
      const data = (await res.json()) as PlatformStateResponse;
      setScenario(targetScenario);
      setState(data);
      setPipelineResult(data.pipelineStatus);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach OpsGuard API');
    } finally {
      setLoadingState(false);
    }
  }, []);

  const fetchFxAndAudit = useCallback(async () => {
    try {
      const [fxRes, auditRes] = await Promise.all([
        fetch('/api/fx/brl-pln'),
        fetch('/api/audit-log'),
      ]);
      if (fxRes.ok) {
        setFx((await fxRes.json()) as FxQuoteResponse);
      }
      if (auditRes.ok) {
        const auditData = (await auditRes.json()) as { auditLog: HitlAuditRecord[] };
        setAuditLog(auditData.auditLog ?? []);
      }
    } catch {
      // Non-blocking background metadata fetch
    }
  }, []);

  const handleRunEvals = useCallback(async () => {
    setRunningEvals(true);
    try {
      const res = await fetch('/api/evals/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ useLiveLlm: false }),
      });
      if (res.ok) {
        setEvalReport((await res.json()) as EvalSuiteReport);
      }
    } finally {
      setRunningEvals(false);
    }
  }, []);

  useEffect(() => {
    void fetchPlatformState('BASELINE');
    void fetchFxAndAudit();
    void handleRunEvals();
  }, [fetchPlatformState, fetchFxAndAudit, handleRunEvals]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [activeTab]);

  const handleRunPipeline = async () => {
    setRunningPipeline(true);
    try {
      const res = await fetch('/api/pipeline/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenario }),
      });
      if (res.ok) {
        setPipelineResult((await res.json()) as IdempotentLoadResult);
      }
    } finally {
      setRunningPipeline(false);
    }
  };

  const handleRecordDecision = async (
    incident: Incident,
    decision: 'APPROVE_DISPATCH' | 'MARK_FALSE_POSITIVE',
    note: string
  ) => {
    const res = await fetch(`/api/incidents/${encodeURIComponent(incident.id)}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision,
        note,
        incidentTitle: incident.title,
        category: incident.category,
        severity: incident.severity,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { auditLog: HitlAuditRecord[] };
      setAuditLog(data.auditLog);
    }
  };

  const activeNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];

  const renderSidebarNav = () => (
    <div className="flex flex-col h-full">
      <div className="h-14 px-5 flex items-center justify-between border-b border-[#1E293B]">
        <span className="text-sm font-bold tracking-tight text-[#F8FAFC] whitespace-nowrap">
          Olist OpsGuard AI
        </span>
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden p-1.5 text-[#94A3B8] hover:text-white rounded-md"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Primary navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          const incidentCount =
            item.id === 'triage' && state ? state.incidents.length : 0;
          const failedContractsCount =
            item.id === 'contracts' && state ? state.contracts.failedCount : 0;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileNavOpen(false);
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-[#172136] text-[#F8FAFC]'
                  : 'text-[#94A3B8] hover:text-[#E2E8F0] hover:bg-[#111827]'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isActive ? 'text-[#60A5FA]' : 'text-[#64748B]'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </span>
              {incidentCount > 0 && (
                <span className="font-mono text-[11px] text-[#F87171] tabular-nums">
                  {incidentCount}
                </span>
              )}
              {failedContractsCount > 0 && (
                <span className="font-mono text-[11px] text-[#F87171] tabular-nums">
                  {failedContractsCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="px-5 py-4 border-t border-[#1E293B] text-[11px] text-[#64748B] space-y-1 font-mono tabular-nums">
        <div>Scenario: {scenario}</div>
        <div>
          FX BRL/PLN: {fx ? `${fx.rate.toFixed(4)} (${fx.source})` : 'Loading...'}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0B0F17] text-[#E6EDF7] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-[#1E293B] bg-[#0D1320] sticky top-0 h-screen">
        {renderSidebarNav()}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[80vw] bg-[#0D1320] border-r border-[#1E293B] h-full">
            {renderSidebarNav()}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb Left + 1 Primary Action Right */}
        <header className="h-14 px-4 sm:px-6 border-b border-[#1E293B] bg-[#0B0F17] sticky top-0 z-30 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 -ml-1.5 text-[#94A3B8] hover:text-white rounded-md"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 text-xs sm:text-sm min-w-0">
              <span className="text-[#64748B] hidden sm:inline whitespace-nowrap">
                Olist OpsGuard AI
              </span>
              <span className="text-[#334155] hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-[#F8FAFC] truncate">{activeNav.label}</h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {scenario !== 'BASELINE' ? (
              <button
                type="button"
                onClick={() => void fetchPlatformState('BASELINE')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#334155] text-[#E2E8F0] hover:bg-[#1E293B] transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Reset Baseline</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('evals');
                  void handleRunEvals();
                }}
                className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-[#3B82F6] text-white hover:bg-[#2563EB] transition-colors whitespace-nowrap"
              >
                Run 25-Case Evals
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1360px] w-full mx-auto">
          {errorMsg && (
            <div className="mb-4 p-4 rounded-md border border-[#7F1D1D] bg-[#450A0A]/40 text-xs text-[#FCA5A5]">
              {errorMsg}
            </div>
          )}

          {!state && loadingState ? (
            <div className="space-y-4 animate-pulse">
              <div className="h-28 rounded-lg bg-[#111827] border border-[#1E293B]" />
              <div className="h-72 rounded-lg bg-[#111827] border border-[#1E293B]" />
            </div>
          ) : (
            state && (
              <>
                {activeTab === 'overview' && (
                  <OverviewTab
                    state={state}
                    fx={fx}
                    loadingScenario={loadingState}
                    onSelectScenario={(s) => void fetchPlatformState(s)}
                    onOpenTriage={() => setActiveTab('triage')}
                  />
                )}
                {activeTab === 'contracts' && pipelineResult && (
                  <DataContractsTab
                    state={state}
                    pipelineResult={pipelineResult}
                    runningPipeline={runningPipeline}
                    onRunPipeline={() => void handleRunPipeline()}
                  />
                )}
                {activeTab === 'triage' && (
                  <TriageHitlTab
                    incidents={state.incidents}
                    auditLog={auditLog}
                    onInjectScenario={(s) => void fetchPlatformState(s)}
                    onRecordDecision={handleRecordDecision}
                  />
                )}
                {activeTab === 'evals' && (
                  <EvalsTab
                    report={evalReport}
                    running={runningEvals}
                    onRunEvals={() => void handleRunEvals()}
                  />
                )}
                {activeTab === 'architecture' && (
                  <ArchitectureTab benchmark={state.benchmark} />
                )}
              </>
            )
          )}
        </main>
      </div>
    </div>
  );
}
