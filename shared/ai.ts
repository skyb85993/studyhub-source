/** AI provider/채팅 공용 계약 (GOAL-7-1). 자격증명/API 키는 절대 포함하지 않는다. */

export const AI_PROVIDER_TYPES = [
  'lmstudio', 'ollama', 'openai-compatible', 'openai', 'gemini', 'claude', 'openrouter', 'groq',
] as const;
export type AIProviderType = (typeof AI_PROVIDER_TYPES)[number];

export const AI_PROVIDER_LABELS: Record<AIProviderType, string> = {
  lmstudio: 'LM Studio (로컬)',
  ollama: 'Ollama (로컬)',
  'openai-compatible': 'OpenAI 호환 엔드포인트',
  openai: 'OpenAI',
  gemini: 'Google Gemini',
  claude: 'Anthropic Claude',
  openrouter: 'OpenRouter',
  groq: 'Groq',
};

export const AI_PROVIDER_DEFAULT_URLS: Record<AIProviderType, string> = {
  lmstudio: 'http://127.0.0.1:1234/v1',
  ollama: 'http://127.0.0.1:11434',
  'openai-compatible': 'http://127.0.0.1:1234/v1',
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  claude: 'https://api.anthropic.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  groq: 'https://api.groq.com/openai/v1',
};

/** 엔드포인트 위치 — 로컬 전용 모드/승인 정책 판단용 */
export type EndpointScope = 'localhost' | 'lan' | 'remote';
export type CapabilityValue = boolean | 'unknown';

export type ModelCapabilities = {
  stream: CapabilityValue;
  toolCalling: CapabilityValue;
  vision: CapabilityValue;
  reasoning: CapabilityValue;
  contextTokens: number | null;
};

export type AIModel = {
  id: string;
  label: string;
  capabilities: ModelCapabilities;
  discovered: boolean;
};

export type AIProviderConfig = {
  id: string;
  type: AIProviderType;
  label: string;
  baseUrl: string;
  /** 사용자가 수동 입력한 모델 ID. 자동 발견과 병합되어 표시된다. */
  manualModelIds: string[];
  taskModels: { chat: string | null; embedding: string | null; reasoning: string | null };
  enabled: boolean;
  hasKey: boolean;
  endpointScope: EndpointScope;
};

export type AIProviderConnection = {
  ok: boolean;
  latencyMs: number | null;
  models: AIModel[];
  error: string | null;
};

export type ChatRole = 'user' | 'assistant' | 'system';
export type ChatMessage = {
  id: string;
  role: ChatRole;
  content: string;
  reasoning: string | null;
  createdAt: string;
  latencyMs: number | null;
  usage: { promptTokens: number | null; completionTokens: number | null; totalTokens: number | null; cost: number | null } | null;
  citations?: Array<import('./rag').RagCitation>;
};

export type ChatSession = {
  id: string;
  title: string;
  systemPrompt: string;
  providerId: string | null;
  modelId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ChatStreamEvent =
  | { type: 'status'; status: 'starting' | 'streaming' | 'retrying' | 'done' | 'error' | 'cancelled'; attempt?: number }
  | { type: 'delta'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'ragprogress'; phase: string; processed: number; total: number }
  | { type: 'agent'; event: import('./agent').AgentEvent }
  | { type: 'learning'; event: import('./learning').LearningEvent }
  | { type: 'message'; message: ChatMessage }
  | { type: 'error'; code: string; message: string };

export const AI_OPERATIONS = [
  'providers.list', 'providers.save', 'providers.remove', 'providers.test', 'providers.models',
  'sessions.list', 'sessions.create', 'sessions.rename', 'sessions.delete', 'sessions.setModel', 'sessions.setSystemPrompt',
  'messages.list', 'chat.send', 'chat.cancel',
  'rag.status', 'rag.reindex', 'rag.cancel', 'rag.search', 'rag.summary', 'rag.sources',
  'agent.tools', 'agent.start', 'agent.approve', 'agent.deny', 'agent.cancel', 'agent.pending', 'agent.audit', 'agent.undo', 'agent.undoList',
  'learning.plan', 'learning.questions', 'learning.mistakes', 'learning.image', 'learning.workflow', 'learning.cancel', 'learning.executeTools',
] as const;
export type AIOperation = (typeof AI_OPERATIONS)[number];

export const AI_INPUT_OPERATIONS = new Set<AIOperation>([
  'providers.save', 'providers.remove', 'providers.test', 'providers.models',
  'sessions.create', 'sessions.rename', 'sessions.delete', 'sessions.setModel', 'sessions.setSystemPrompt',
  'chat.send', 'chat.cancel',
  'rag.reindex', 'rag.search', 'rag.summary',
  'agent.start', 'agent.approve', 'agent.deny', 'agent.cancel', 'agent.undo',
  'learning.plan', 'learning.questions', 'learning.image', 'learning.workflow', 'learning.cancel', 'learning.executeTools',
]);

export function isAIOperation(value: unknown): value is AIOperation {
  return typeof value === 'string' && (AI_OPERATIONS as readonly string[]).includes(value);
}

export function parseAIInvoke(value: unknown): { op: AIOperation; payload?: unknown } {
  if (typeof value !== 'object' || value === null) throw new Error('AI 요청이 객체가 아닙니다.');
  const record = value as Record<string, unknown>;
  if (!isAIOperation(record.op)) throw new Error('허용되지 않은 AI 작업입니다.');
  if (AI_INPUT_OPERATIONS.has(record.op)) {
    const payload = record.payload;
    if (typeof payload !== 'object' || payload === null ||
        typeof (payload as Record<string, unknown>).input !== 'object' ||
        (payload as Record<string, unknown>).input === null) {
      throw new Error('AI 입력 형식이 올바르지 않습니다.');
    }
  }
  return { op: record.op, payload: record.payload };
}

export function isProviderType(value: unknown): value is AIProviderType {
  return typeof value === 'string' && (AI_PROVIDER_TYPES as readonly string[]).includes(value);
}
