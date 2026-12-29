import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Play, ArrowRight } from 'lucide-react';
import type { IdempotentLoadResult, PlatformStateResponse } from '../types/api';

interface DataContractsTabProps {
  state: PlatformStateResponse;
  pipelineResult: IdempotentLoadResult;
  runningPipeline: boolean;
  onRunPipeline: () => void;
}

const LINEAGE_LAYERS = [
  {
    name: 'Raw Layer',
    grain: 'Olist CSV / Stream + NBP Live FX',
    tables: 'orders, order_items, products, reviews, sellers, fx_brl_pln',
  },
  {
    name: 'Staging Layer',
    grain: 'Typed & Cleaned Views',
    tables: 'stg_orders, stg_order_items, stg_products, stg_reviews',
  },
  {
    name: 'Intermediate Layer',
    grain: 'Dual Grain Enforcement',
    tables: 'int_order_facts (1/order) · int_seller_order_facts (order × seller)',
  },
  {
    name: 'Marts Layer',
    grain: 'Additive Risk & Pareto',
    tables: 'mart_seller_risk, mart_category_risk, mart_revenue_concentration',
  },
];

export const DataContractsTab: React.FC<DataContractsTabProps> = ({
  state,
  pipelineResult,
  runningPipeline,
  onRunPipeline,
}) => {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({
    delivered_after_created_timestamp: true,
  });

  const toggleSql = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-6">
      {/* 4-Layer Medallion / dbt Lineage Visualization */}
      <section className="border border-[#1E293B] rounded-lg bg-[#111827] p-5">
        <div className="mb-4">
          <h2 className="text-base font-semibold text-[#F8FAFC]">
            dbt Transformation Lineage &amp; Grain Preservation
          </h2>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Enforces strict separation between order grain (int_order_facts) and seller-order grain (int_seller_order_facts) so GMV stays 100% additive with zero fan-out.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-3">
          {LINEAGE_LAYERS.map((layer, index) => (
            <div key={layer.name} className="flex items-stretch gap-2">
              <div className="flex-1 rounded-md border border-[#1E293B] bg-[#0D1320] p-4">
                <div className="flex items-center justify-between text-xs text-[#64748B] font-mono">
                  <span>Layer 0{index + 1}</span>
                </div>
                <div className="mt-1.5 text-sm font-semibold text-[#F8FAFC]">{layer.name}</div>
                <div className="mt-1 text-xs text-[#60A5FA]">{layer.grain}</div>
                <div className="mt-2.5 pt-2.5 border-t border-[#1E293B] text-xs text-[#94A3B8] font-mono leading-relaxed">
                  {layer.tables}
                </div>
              </div>
              {index < LINEAGE_LAYERS.length - 1 && (
                <div className="hidden lg:flex items-center text-[#334155]" aria-hidden="true">
                  <ArrowRight className="w-4 h-4" />
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Idempotent Pipeline Control Bar */}
      <section className="border border-[#1E293B] rounded-lg bg-[#111827] p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-[#F8FAFC]">
            Idempotent UPSERT Loader (Key: order_id)
          </h2>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-[#94A3B8]">
            <span>
              Pipeline runs: <strong className="text-[#F8FAFC]">{pipelineResult.runCount}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Processed records:{' '}
              <strong className="text-[#F8FAFC]">
                {pipelineResult.incomingRows.toLocaleString()}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Stored unique orders:{' '}
              <strong className="text-[#F8FAFC]">
                {pipelineResult.storedUniqueOrders.toLocaleString()}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-[#22C55E]">
              Duplicates blocked: {pipelineResult.duplicatesBlocked}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onRunPipeline}
          disabled={runningPipeline}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-[#3B82F6] text-white hover:bg-[#2563EB] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
        >
          <Play className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{runningPipeline ? 'Running Pipeline...' : 'Run Idempotent Pipeline'}</span>
        </button>
      </section>

      {/* 8 Data Contracts Table with Expandable SQL */}
      <section className="border border-[#1E293B] rounded-lg bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#1E293B] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#F8FAFC]">
              8 Hard Data Contracts (SQL / dbt Tests)
            </h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Expand any contract row to inspect the exact SQL validation query enforced prior to mart publication.
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums">
            <span className={state.contracts.failedCount === 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'}>
              {state.contracts.scoreLabel}
            </span>
            <span className="mx-2 text-[#475569]">·</span>
            <span className="text-[#94A3B8]">Scenario: {state.scenario}</span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#0D1320] text-[#94A3B8] border-b border-[#1E293B]">
              <tr>
                <th className="py-2.5 px-5 font-medium">Contract Rule</th>
                <th className="py-2.5 px-4 font-medium">Layer</th>
                <th className="py-2.5 px-4 font-medium">Threshold</th>
                <th className="py-2.5 px-4 font-medium text-right">Failing Rows</th>
                <th className="py-2.5 px-4 font-medium">Status</th>
                <th className="py-2.5 px-5 font-medium text-right">SQL Query</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E293B]">
              {state.contracts.contracts.map((contract) => {
                const isExpanded = Boolean(expandedIds[contract.id]);
                const isPass = contract.status === 'PASS';
                return (
                  <React.Fragment key={contract.id}>
                    <tr className="hover:bg-[#162033] transition-colors">
                      <td className="py-3 px-5">
                        <div className="font-mono text-[#E6EDF7] font-medium">{contract.name}</div>
                        <div className="text-[#64748B] mt-0.5">{contract.description}</div>
                      </td>
                      <td className="py-3 px-4 text-[#94A3B8] whitespace-nowrap">{contract.layer}</td>
                      <td className="py-3 px-4 text-[#94A3B8] font-mono">{contract.threshold}</td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums ${
                          contract.failingRows > 0 ? 'text-[#F87171] font-semibold' : 'text-[#CBD5E1]'
                        }`}
                      >
                        {contract.failingRows.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 font-mono whitespace-nowrap">
                        <span className={isPass ? 'text-[#22C55E] font-medium' : 'text-[#EF4444] font-semibold'}>
                          {contract.status}
                        </span>
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => toggleSql(contract.id)}
                          className="inline-flex items-center gap-1 text-[#60A5FA] hover:text-[#93C5FD] transition-colors font-medium"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          <span>{isExpanded ? 'Hide SQL' : 'Inspect SQL'}</span>
                        </button>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-[#0B0F17]">
                        <td colSpan={6} className="px-5 py-3.5">
                          <div className="text-xs text-[#94A3B8] mb-2 font-mono">
                            Observed: {contract.observedValue} · Rows checked: {contract.totalChecked.toLocaleString()}
                          </div>
                          <pre className="p-3.5 rounded-md bg-[#0D1320] border border-[#1E293B] text-[#CBD5E1] font-mono text-xs overflow-x-auto leading-relaxed">
                            <code>{contract.sqlQuery}</code>
                          </pre>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
