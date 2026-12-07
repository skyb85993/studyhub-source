/**
 * 도구 레지스트리 (GOAL-7-3). 격리 테스트 도구만 등록한다.
 * 실제 기능 연결은 GOAL-7-4에서 별도 승인 후 진행하며, 여기에는 셸/DB/파일/네트워크 도구가 없다.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { ToolCall, ToolDefinition, ToolFieldSchema, ToolResult, ToolRisk, UndoContract, AffectedEntity } from '../../shared/agent';

/**
 * 되돌리기 항목. 테스트 도구는 key/previous 스냅샷을, 프로덕션 도구는
 * 실제 서비스를 호출하는 restore/verify 클로저를 사용한다.
 * verify는 실행 직전 현재 엔티티 상태를 확인해 stale undo(덮어쓰기)를 막는다.
 */
export type UndoEntry = {
  key?: string;
  previous?: string | null;
  expiresAt: number;
  restore?: () => void | Promise<void>;
  verify?: () => boolean | Promise<boolean>;
};

export type ToolOutcome = {
  data: Record<string, unknown>;
  undo?: { target: string; description: string; restore: () => void | Promise<void>; verify?: () => boolean | Promise<boolean> };
  affected?: AffectedEntity[];
  verification?: 'verified' | 'unverified';
};

export type ToolDescribeResult = { target: string; description: string; affected?: AffectedEntity[] };
import { AIError } from '../ai/errors';
import { redactArguments } from './audit';

export const TEST_TOOLS: ToolDefinition[] = [
  {
    name: 'test.echo', description: '입력 문자열을 그대로 반환하는 읽기 전용 테스트 도구',
    risk: 'R0', parallelSafe: true,
    inputSchema: { text: { type: 'string', required: true, max: 500 } },
  },
  {
    name: 'test.sum', description: '두 숫자를 더하는 읽기 전용 테스트 도구',
    risk: 'R0', parallelSafe: true,
    inputSchema: { a: { type: 'number', required: true }, b: { type: 'number', required: true } },
  },
  {
    name: 'test.read', description: '가상의 로컬 값을 읽는 읽기 전용 테스트 도구',
    risk: 'R0', parallelSafe: true,
    inputSchema: { key: { type: 'string', required: true, max: 100 } },
  },
  {
    name: 'test.write', description: '가상의 로컬 값을 기록하는 되돌릴 수 있는 테스트 도구',
    risk: 'R1', parallelSafe: false,
    inputSchema: { key: { type: 'string', required: true, max: 100 }, value: { type: 'string', required: true, max: 500 } },
  },
  {
    name: 'test.delete', description: '가상의 로컬 값을 삭제하는 파괴적 테스트 도구',
    risk: 'R2', parallelSafe: false,
    inputSchema: { key: { type: 'string', required: true, max: 100 } },
  },
  {
    name: 'test.external', description: '외부 쓰기 도구 — Phase 7에서 항상 비활성',
    risk: 'R3', parallelSafe: false, disabled: true,
    inputSchema: { message: { type: 'string', required: true, max: 500 } },
  },
  {
    name: 'test.fail', description: '지정된 횟수까지 실패하는 재시도 테스트 도구',
    risk: 'R0', parallelSafe: false,
    inputSchema: { failTimes: { type: 'number', required: true, min: 0, max: 5 } },
  },
];

function validateField(schema: ToolFieldSchema, value: unknown, name: string): void {
  if (typeof value !== schema.type) throw new AIError('INVALID_REQUEST', `인자 '${name}'의 형식이 올바르지 않습니다.`);
  if (schema.type === 'string') {
    const v = value as string;
    if (schema.min !== undefined && v.length < schema.min) throw new AIError('INVALID_REQUEST', `인자 '${name}'가 너무 짧습니다.`);
    if (schema.max !== undefined && v.length > schema.max) throw new AIError('INVALID_REQUEST', `인자 '${name}'가 너무 깁니다.`);
    if (schema.pattern && !new RegExp(schema.pattern).test(v)) throw new AIError('INVALID_REQUEST', `인자 '${name}' 형식이 올바르지 않습니다.`);
    if (schema.enum && !schema.enum.includes(v)) throw new AIError('INVALID_REQUEST', `인자 '${name}' 값이 허용 목록에 없습니다.`);
  } else if (schema.type === 'number') {
    const v = value as number;
    if (!Number.isFinite(v)) throw new AIError('INVALID_REQUEST', `인자 '${name}'가 유한 숫자가 아닙니다.`);
    if (schema.min !== undefined && v < schema.min) throw new AIError('INVALID_REQUEST', `인자 '${name}'가 최소값보다 작습니다.`);
    if (schema.max !== undefined && v > schema.max) throw new AIError('INVALID_REQUEST', `인자 '${name}'가 최대값보다 큽니다.`);
  }
}

export function canonicalArguments(args: Record<string, unknown>): string {
  return JSON.stringify(Object.keys(args).sort().reduce<Record<string, unknown>>((acc, key) => {
    acc[key] = args[key]; return acc;
  }, {}));
}
export function argumentsHash(args: Record<string, unknown>): string {
  return createHash('sha256').update(canonicalArguments(args)).digest('hex');
}

export function createToolRegistry(tools: ToolDefinition[] = TEST_TOOLS) {
  const map = new Map(tools.map((t) => [t.name, t]));

  function discover(): ToolDefinition[] {
    return [...map.values()];
  }
  function get(name: string): ToolDefinition {
    const tool = map.get(name);
    if (!tool) throw new AIError('INVALID_REQUEST', `알 수 없는 도구입니다: ${name}`);
    if (tool.disabled) throw new AIError('AUTH_FAILED', `비활성화된 도구입니다: ${name}`);
    return tool;
  }
  function validate(call: ToolCall): Record<string, unknown> {
    const tool = get(call.name);
    const args = call.arguments;
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new AIError('INVALID_REQUEST', '도구 인자가 객체가 아닙니다.');
    const allowed = new Set(Object.keys(tool.inputSchema));
    for (const key of Object.keys(args)) {
      if (!allowed.has(key)) throw new AIError('INVALID_REQUEST', `허용되지 않은 인자입니다: ${key}`);
    }
    for (const [key, schema] of Object.entries(tool.inputSchema)) {
      const value = args[key];
      if (value === undefined) {
        if (schema.required) throw new AIError('INVALID_REQUEST', `필수 인자가 없습니다: ${key}`);
        continue;
      }
      validateField(schema, value, key);
    }
    return args;
  }

  /** 격리 테스트 도구 실행 — 실제 서비스/파일/네트워크에 접근하지 않는다. */
  function execute(
    call: ToolCall,
    validated: Record<string, unknown>,
    state: Map<string, string>,
    failCounts: Map<string, number>,
    undoStore: Map<string, UndoEntry>,
  ): ToolResult {
    const started = Date.now();
    const tool = get(call.name);
    let undo: UndoContract | undefined;
    try {
      let data: Record<string, unknown>;
      switch (call.name) {
        case 'test.echo': data = { echoed: String(validated.text) }; break;
        case 'test.sum': data = { sum: Number(validated.a) + Number(validated.b) }; break;
        case 'test.read': data = { key: String(validated.key), value: state.get(String(validated.key)) ?? null }; break;
        case 'test.write': {
          const key = String(validated.key);
          const previous = state.has(key) ? state.get(key)! : null;
          const token = randomUUID();
          const expiresAt = Date.now() + 10 * 60 * 1000;
          undoStore.set(token, { key, previous, expiresAt });
          undo = {
            token, tool: call.name, target: key,
            description: previous === null ? `이전에 없던 값 '${key}' 제거` : `값 '${key}'을 이전 값으로 복원`,
            expiresAt: new Date(expiresAt).toISOString(),
          };
          state.set(key, String(validated.value));
          data = { saved: true, key };
          break;
        }
        case 'test.delete': {
          const existed = state.delete(String(validated.key));
          data = { deleted: existed, key: String(validated.key) };
          break;
        }
        case 'test.fail': {
          const count = (failCounts.get(call.id) ?? 0) + 1;
          failCounts.set(call.id, count);
          if (count <= Number(validated.failTimes)) throw new AIError('PROVIDER_ERROR', '모의 도구 실패', true);
          data = { ok: true, attempts: count };
          break;
        }
        default: throw new AIError('INVALID_REQUEST', `실행할 수 없는 도구입니다: ${call.name}`);
      }
      return { callId: call.id, tool: call.name, ok: true, arguments: redactArguments(validated), data, risk: tool.risk, durationMs: Date.now() - started, undo };
    } catch (error) {
      const normalized = error instanceof AIError ? error : new AIError('PROVIDER_ERROR', '도구 실행에 실패했습니다.');
      return {
        callId: call.id, tool: call.name, ok: false, arguments: redactArguments(validated),
        error: { code: normalized.code, message: normalized.message },
        risk: tool.risk, durationMs: Date.now() - started,
      };
    }
  }

  /** R1 undo 계약 토큰으로 이전 상태를 복원한다. 토큰이 없거나 만료되면 실패. */
  function undo(token: string, state: Map<string, string>, undoStore: Map<string, { key: string; previous: string | null; expiresAt: number }>): boolean {
    const entry = undoStore.get(token);
    if (!entry) return false;
    undoStore.delete(token); // 1회성 — 재생 방지
    if (entry.expiresAt <= Date.now()) return false; // 만료된 계약
    if (entry.previous === null) state.delete(entry.key);
    else state.set(entry.key, entry.previous);
    return true;
  }

  return { discover, get, validate, execute, undo };
}

export type ToolRegistry = {
  discover(): ToolDefinition[];
  get(name: string): ToolDefinition;
  validate(call: ToolCall): Record<string, unknown>;
  /** 승인 전에 실제 대상/영향 레코드를 조회해 표시한다(쓰기 도구만). */
  describe?(call: ToolCall): { target: string; description: string; affected?: AffectedEntity[] };
  execute(call: ToolCall, validated: Record<string, unknown>, state: Map<string, string>, failCounts: Map<string, number>, undoStore: Map<string, UndoEntry>): ToolResult | Promise<ToolResult>;
  undo(token: string, state: Map<string, string>, undoStore: Map<string, UndoEntry>): boolean | Promise<boolean>;
};
export function riskAllowsExecution(risk: ToolRisk): boolean {
  return risk !== 'R3';
}
