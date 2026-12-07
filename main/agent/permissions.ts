/** 도구 권한/승인 계층 (GOAL-7-3). 권한은 모델 출력과 무관하게 Main에서 강제한다. */
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { AffectedEntity, ApprovalRequest, ToolCall, ToolDefinition } from '../../shared/agent';
import { AIError } from '../ai/errors';
import { argumentsHash } from './registry';

type AnyRow = Record<string, unknown>;
export const APPROVAL_TTL_MS = 60_000;

function toDTO(row: AnyRow): ApprovalRequest {
  return {
    id: String(row.id), sessionId: String(row.session_id), tool: String(row.tool),
    argumentsHash: String(row.arguments_hash), target: String(row.target),
    risk: String(row.risk) as ApprovalRequest['risk'], description: String(row.description ?? ''),
    affected: JSON.parse(String(row.affected ?? '[]')) as AffectedEntity[],
    expiresAt: new Date(Number(row.expires_at)).toISOString(),
    status: String(row.status) as ApprovalRequest['status'],
  };
}

export function targetOf(call: ToolCall): string {
  const key = call.arguments.key ?? call.arguments.text ?? call.arguments.message;
  return typeof key === 'string' && key ? key.slice(0, 120) : `${call.name}:${argumentsHash(call.arguments).slice(0, 12)}`;
}

export function createPermissionStore(db: Database.Database, now: () => number = () => Date.now()) {
  function issue(sessionId: string, call: ToolCall, tool: ToolDefinition, details?: { target?: string; description?: string; affected?: AffectedEntity[] }): ApprovalRequest {
    const id = randomUUID();
    const expiresAt = now() + APPROVAL_TTL_MS;
    const target = details?.target ?? targetOf(call);
    const affected = details?.affected ?? [];
    const description = details?.description ?? `${tool.description} · 대상: ${target} · 위험: ${tool.risk}`;
    db.prepare(`INSERT INTO agent_approvals
      (id, session_id, tool, arguments_hash, target, risk, description, affected, expires_at, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`).run(
      id, sessionId, call.name, argumentsHash(call.arguments), target, tool.risk, description, JSON.stringify(affected), expiresAt,
    );
    return {
      id, sessionId, tool: call.name, argumentsHash: argumentsHash(call.arguments),
      target, risk: tool.risk, description, affected,
      expiresAt: new Date(expiresAt).toISOString(), status: 'pending',
    };
  }

  function decide(id: string, sessionId: string, decision: 'approved' | 'denied'): ApprovalRequest {
    const row = db.prepare('SELECT * FROM agent_approvals WHERE id = ?').get(id) as AnyRow | undefined;
    if (!row) throw new AIError('NOT_FOUND', '승인 요청을 찾을 수 없습니다.');
    if (String(row.session_id) !== sessionId) throw new AIError('AUTH_FAILED', '다른 세션의 승인 요청입니다.');
    if (String(row.status) !== 'pending') throw new AIError('AUTH_FAILED', '이미 처리되거나 재사용된 승인입니다.');
    if (Number(row.expires_at) <= now()) {
      db.prepare("UPDATE agent_approvals SET status = 'expired' WHERE id = ?").run(id);
      throw new AIError('AUTH_FAILED', '승인이 만료되었습니다.');
    }
    db.prepare('UPDATE agent_approvals SET status = ? WHERE id = ? AND status = ?').run(decision, id, 'pending');
    return toDTO(db.prepare('SELECT * FROM agent_approvals WHERE id = ?').get(id) as AnyRow);
  }

  /**
   * 실행 직전 재검증: 승인 ID·세션·도구·인자 해시·만료·상태를 모두 확인하고
   * 원자적으로 consumed로 전환한다(재생 공격/인자 변조 방지).
   */
  function consume(approvalId: string, sessionId: string, call: ToolCall): void {
    const row = db.prepare('SELECT * FROM agent_approvals WHERE id = ?').get(approvalId) as AnyRow | undefined;
    if (!row) throw new AIError('AUTH_FAILED', '승인 기록이 없습니다.');
    if (String(row.session_id) !== sessionId) throw new AIError('AUTH_FAILED', '세션 불일치로 실행을 거부합니다.');
    if (String(row.tool) !== call.name) throw new AIError('AUTH_FAILED', '승인된 도구와 실행 도구가 다릅니다.');
    if (String(row.arguments_hash) !== argumentsHash(call.arguments)) {
      throw new AIError('AUTH_FAILED', '승인된 인자와 실행 인자가 다릅니다.');
    }
    if (Number(row.expires_at) <= now()) throw new AIError('AUTH_FAILED', '승인이 만료되었습니다.');
    if (String(row.status) !== 'approved') throw new AIError('AUTH_FAILED', '승인되지 않았거나 이미 사용된 요청입니다.');
    const result = db.prepare("UPDATE agent_approvals SET status = 'consumed' WHERE id = ? AND status = 'approved'").run(approvalId);
    if (result.changes !== 1) throw new AIError('AUTH_FAILED', '승인 재사용이 감지되어 실행을 중단합니다.');
  }

  function pending(sessionId?: string): ApprovalRequest[] {
    db.prepare("UPDATE agent_approvals SET status = 'expired' WHERE status IN ('pending','approved') AND expires_at <= ?").run(now());
    const rows = (sessionId
      ? db.prepare("SELECT * FROM agent_approvals WHERE session_id = ? AND status IN ('pending','approved') ORDER BY created_at DESC LIMIT 50").all(sessionId)
      : db.prepare("SELECT * FROM agent_approvals WHERE status IN ('pending','approved') ORDER BY created_at DESC LIMIT 50").all()) as AnyRow[];
    return rows.map(toDTO);
  }

  return { issue, decide, consume, pending };
}

export type PermissionStore = ReturnType<typeof createPermissionStore>;
