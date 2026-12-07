/** 마스킹된 에이전트 감사 기록 (GOAL-7-3). 토큰/키/비밀 값은 남기지 않는다. */
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { AgentAuditEntry, ToolResult } from '../../shared/agent';

const SECRET_KEY = /key|token|secret|password|authorization|credential/i;

export function redactArguments(args: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(args).map(([key, value]) => [
    key,
    SECRET_KEY.test(key) ? '[REDACTED]' : typeof value === 'string' ? value.slice(0, 200) : value,
  ]));
}

export type AuditStore = ReturnType<typeof createAuditStore>;

export function createAuditStore(db: Database.Database) {
  function record(sessionId: string, result: ToolResult, args: Record<string, unknown>): AgentAuditEntry {
    const entry: AgentAuditEntry = {
      id: randomUUID(), sessionId, tool: result.tool, risk: result.risk,
      arguments: redactArguments(args), ok: result.ok,
      errorCode: result.error?.code ?? null, createdAt: new Date().toISOString(),
    };
    db.prepare(`INSERT INTO agent_audit (id, session_id, tool, risk, arguments, ok, error_code, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      entry.id, entry.sessionId, entry.tool, entry.risk, JSON.stringify(entry.arguments),
      entry.ok ? 1 : 0, entry.errorCode, entry.createdAt,
    );
    return entry;
  }
  function list(sessionId?: string, limit = 100): AgentAuditEntry[] {
    const rows = (sessionId
      ? db.prepare('SELECT * FROM agent_audit WHERE session_id = ? ORDER BY created_at DESC LIMIT ?').all(sessionId, limit)
      : db.prepare('SELECT * FROM agent_audit ORDER BY created_at DESC LIMIT ?').all(limit)) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id), sessionId: String(r.session_id), tool: String(r.tool),
      risk: String(r.risk) as AgentAuditEntry['risk'],
      arguments: JSON.parse(String(r.arguments ?? '{}')) as Record<string, unknown>,
      ok: Number(r.ok) === 1, errorCode: r.error_code === null || r.error_code === undefined ? null : String(r.error_code),
      createdAt: String(r.created_at),
    }));
  }
  return { record, list };
}
