/** 에이전트 오케스트레이션 공용 계약 (GOAL-7-3). 실제 기능 도구는 GOAL-7-4에서 연결한다. */

export type ToolRisk = 'R0' | 'R1' | 'R2' | 'R3';

export type ToolFieldSchema = {
  type: 'string' | 'number' | 'boolean';
  required?: boolean;
  description?: string;
  min?: number;
  max?: number;
  pattern?: string;
  enum?: string[];
};

export type ToolDefinition = {
  name: string;
  description: string;
  risk: ToolRisk;
  parallelSafe: boolean;
  inputSchema: Record<string, ToolFieldSchema>;
  /** R3는 Phase 7에서 비활성화 — 정의만 존재하고 실행되지 않는다 */
  disabled?: boolean;
};

export type ToolCall = {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
};

/** 되돌릴 수 있는 로컬 쓰기(R1)의 실행 후 계약 — 토큰으로만 복원하며 대상/내용을 명시한다. */
export type UndoContract = {
  token: string;
  tool: string;
  target: string;
  description: string;
  expiresAt: string | null;
};

/** 도구가 실제로 영향을 준 레코드 — 결과 검증과 GUI 갱신에 사용한다. */
export type AffectedEntity = { kind: string; id: string; label?: string };

export type ToolResult = {
  callId: string;
  tool: string;
  ok: boolean;
  /** 승인 카드/결과 카드에 표시할 인자(민감값은 Main에서 마스킹) */
  arguments: Record<string, unknown>;
  data?: Record<string, unknown>;
  error?: { code: string; message: string };
  risk: ToolRisk;
  durationMs: number;
  undo?: UndoContract;
  affected?: AffectedEntity[];
  /** 실행 후 실제 상태를 재조회했는지 — 'unverified'면 성공을 보장하지 않는다 */
  verification?: 'verified' | 'unverified';
};

export type ApprovalRequest = {
  id: string;
  sessionId: string;
  tool: string;
  argumentsHash: string;
  target: string;
  risk: ToolRisk;
  description: string;
  /** 승인 전에 보여줄 영향 레코드(도구가 사전 조회한 실제 데이터) */
  affected?: AffectedEntity[];
  expiresAt: string;
  status: 'pending' | 'approved' | 'denied' | 'expired' | 'consumed';
};

export type AgentEvent =
  | { type: 'status'; status: 'starting' | 'planning' | 'tool' | 'done' | 'error' | 'cancelled' }
  | { type: 'delta'; text: string }
  | { type: 'plan'; steps: ToolCall[] }
  | { type: 'tool'; result: ToolResult }
  | { type: 'approval'; request: ApprovalRequest }
  | { type: 'progress'; processed: number; total: number }
  | { type: 'error'; code: string; message: string };

export type AgentResult = {
  text: string;
  toolCalls: ToolResult[];
  approvals: ApprovalRequest[];
  undoContracts: UndoContract[];
  budget: { tokensUsed: number; tokenLimit: number; cost: number | null; costLimit: number | null };
  stopped: 'done' | 'denied' | 'cancelled' | 'limit' | 'error' | 'fallback';
  usage: { promptTokens: number | null; completionTokens: number | null; totalTokens: number | null } | null;
};

export type AgentAuditEntry = {
  id: string;
  sessionId: string;
  tool: string;
  risk: ToolRisk;
  arguments: Record<string, unknown>;
  ok: boolean;
  errorCode: string | null;
  createdAt: string;
};

export function isToolRisk(value: unknown): value is ToolRisk {
  return value === 'R0' || value === 'R1' || value === 'R2' || value === 'R3';
}
