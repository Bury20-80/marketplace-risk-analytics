// Persistent file-backed HITL Audit Log store with safe path confinement

import fs from 'node:fs';
import path from 'node:path';

export type HitlDecisionAction = 'APPROVE_DISPATCH' | 'MARK_FALSE_POSITIVE';

export interface HitlAuditRecord {
  auditId: string;
  incidentId: string;
  incidentTitle: string;
  category: string;
  severity: string;
  decision: HitlDecisionAction;
  operator: string;
  note: string;
  decidedAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const AUDIT_FILE = path.resolve(DATA_DIR, 'hitl_audit_log.json');

function assertSafePath(target: string): void {
  if (!target.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid audit storage path');
  }
}

export function loadAuditLog(): HitlAuditRecord[] {
  assertSafePath(AUDIT_FILE);
  try {
    if (!fs.existsSync(AUDIT_FILE)) {
      return [];
    }
    const raw = fs.readFileSync(AUDIT_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed as HitlAuditRecord[];
    }
    return [];
  } catch {
    return [];
  }
}

export function appendAuditDecision(entry: Omit<HitlAuditRecord, 'auditId' | 'decidedAt'>): HitlAuditRecord {
  assertSafePath(AUDIT_FILE);
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const existing = loadAuditLog();
  const record: HitlAuditRecord = {
    auditId: `AUD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    decidedAt: new Date().toISOString(),
    ...entry,
  };
  const updated = [record, ...existing].slice(0, 200);
  fs.writeFileSync(AUDIT_FILE, JSON.stringify(updated, null, 2), 'utf-8');
  return record;
}
