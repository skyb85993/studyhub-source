import type { AIProviderType, AIModel, ModelCapabilities } from '../../../shared/ai';
import type { ToolDefinition } from '../../../shared/agent';

export type ParsedToolCall = { id: string; name: string; arguments: Record<string, unknown> };

export type ChatInputMessage = { role: 'user' | 'assistant' | 'system'; content: string };
export type ChatRequest = {
  model: string;
  messages: ChatInputMessage[];
  systemPrompt?: string;
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
  onReasoning?: (text: string) => void;
  tools?: ToolDefinition[];
};
export type Usage = {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  cost: number | null;
};
export type ChatResult = {
  content: string;
  reasoning: string | null;
  usage: Usage;
  latencyMs: number;
  toolCalls: ParsedToolCall[];
};

export type AIHttpResponse = {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
  body?: ReadableStream<Uint8Array> | null;
};
export type AIFetch = (url: string, init?: {
  method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal;
}) => Promise<AIHttpResponse>;

export type ProviderAdapter = {
  type: AIProviderType;
  baseUrl: string;
  chatStream(request: ChatRequest): Promise<ChatResult>;
  listModels(signal?: AbortSignal): Promise<AIModel[]>;
  capabilities(modelId: string): ModelCapabilities;
};
