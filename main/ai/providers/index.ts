/**
 * AI provider 어댑터 (GOAL-7-1). OpenAI 호환/Ollama/Gemini/Claude 공통 인터페이스.
 * 모델 카탈로그를 하드코딩하지 않고 listModels 결과와 수동 ID만 사용한다.
 * capability는 공급자가 명시하지 않으면 'unknown'으로 표시한다.
 */
import type { AIModel, AIProviderType, ModelCapabilities } from '../../../shared/ai';
import { AIError } from '../errors';
import { readLines, sseData, parseJson } from './stream';
import type { AIHttpResponse, AIFetch, ProviderAdapter, Usage } from './types';

const UNKNOWN_CAPABILITIES: ModelCapabilities = {
  stream: 'unknown', toolCalling: 'unknown', vision: 'unknown', reasoning: 'unknown', contextTokens: null,
};
const EMPTY_USAGE: Usage = { promptTokens: null, completionTokens: null, totalTokens: null, cost: null };

function join(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}
function statusError(status: number): AIError {
  if (status === 401 || status === 403) return new AIError('AUTH_FAILED', 'AI provider 인증에 실패했습니다. 키/권한을 확인해 주세요.');
  if (status === 404) return new AIError('MODEL_NOT_FOUND', '모델 또는 endpoint를 찾을 수 없습니다.');
  if (status === 429) return new AIError('RATE_LIMITED', '요청 한도에 도달했습니다.', true);
  if (status >= 500) return new AIError('PROVIDER_ERROR', 'AI provider 서버 오류가 발생했습니다.', true);
  return new AIError('PROVIDER_ERROR', `AI provider 요청 실패 (HTTP ${status})`);
}
function usageFrom(value: unknown): Usage {
  if (!value || typeof value !== 'object') return EMPTY_USAGE;
  const v = value as Record<string, unknown>;
  const n = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  return {
    promptTokens: n(v.prompt_tokens ?? v.promptTokenCount ?? v.input_tokens),
    completionTokens: n(v.completion_tokens ?? v.candidatesTokenCount ?? v.output_tokens),
    totalTokens: n(v.total_tokens ?? v.totalTokenCount),
    // 가격은 provider가 명시하지 않는 한 추정하지 않는다.
    cost: null,
  };
}
function discovered(id: string, label?: string, extra: Partial<ModelCapabilities> = {}): AIModel {
  return {
    id, label: label || id, discovered: true,
    capabilities: { ...UNKNOWN_CAPABILITIES, stream: true, ...extra },
  };
}

type AdapterOptions = { type: AIProviderType; baseUrl: string; apiKey: string | null; fetchImpl: AIFetch };

function openAICompatible({ type, baseUrl, apiKey, fetchImpl }: AdapterOptions): ProviderAdapter {
  const headers = (): Record<string, string> => ({
    'content-type': 'application/json',
    accept: 'text/event-stream',
    ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
  });
  return {
    type, baseUrl,
    capabilities: () => ({ ...UNKNOWN_CAPABILITIES, stream: true }),
    async listModels(signal) {
      let response: AIHttpResponse;
      try { response = await fetchImpl(join(baseUrl, 'models'), { headers: headers(), signal }); }
      catch { throw new AIError('NETWORK', '모델 목록을 가져오지 못했습니다.', true); }
      if (!response.ok) throw statusError(response.status);
      const data = await response.json() as { data?: Array<{ id?: string }> };
      return (data.data ?? []).map((m) => String(m.id ?? '')).filter(Boolean).map((id) => discovered(id));
    },
    async chatStream(request) {
      const start = Date.now();
      let content = '';
      let reasoning = '';
      let usage = EMPTY_USAGE;
      const toolCalls: Array<{ id: string; name: string; args: string }> = [];
      const messages = [
        ...(request.systemPrompt ? [{ role: 'system', content: request.systemPrompt }] : []),
        ...request.messages,
      ];
      const tools = request.tools?.map((tool) => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: {
            type: 'object',
            properties: Object.fromEntries(Object.entries(tool.inputSchema).map(([key, schema]) => [key, {
              type: schema.type,
              ...(schema.enum ? { enum: schema.enum } : {}),
              ...(schema.description ? { description: schema.description } : {}),
            }])),
            required: Object.entries(tool.inputSchema).filter(([, s]) => s.required).map(([key]) => key),
          },
        },
      }));
      let response: AIHttpResponse;
      try {
        response = await fetchImpl(join(baseUrl, 'chat/completions'), {
          method: 'POST', headers: headers(), signal: request.signal,
          body: JSON.stringify({
            model: request.model, messages, stream: true,
            ...(tools && tools.length ? { tools, tool_choice: 'auto' } : {}),
          }),
        });
      } catch { throw new AIError('NETWORK', 'AI 요청에 연결하지 못했습니다.', true); }
      if (!response.ok) throw statusError(response.status);
      await readLines(response, request, (line) => {
        const data = sseData(line);
        if (!data) return;
        const event = parseJson(data);
        if (!event) return;
        const choices = event.choices as Array<{ delta?: {
          content?: string; reasoning_content?: string; reasoning?: string;
          tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>;
        } }> | undefined;
        const delta = choices?.[0]?.delta;
        if (typeof delta?.content === 'string') { content += delta.content; request.onDelta?.(delta.content); }
        const reason = delta?.reasoning_content ?? delta?.reasoning;
        if (typeof reason === 'string') { reasoning += reason; request.onReasoning?.(reason); }
        for (const call of delta?.tool_calls ?? []) {
          const index = call.index ?? 0;
          if (!toolCalls[index]) toolCalls[index] = { id: String(call.id ?? `call-${index}`), name: '', args: '' };
          if (call.id) toolCalls[index].id = call.id;
          if (call.function?.name) toolCalls[index].name += call.function.name;
          if (call.function?.arguments) toolCalls[index].args += call.function.arguments;
        }
        if (event.usage) usage = usageFrom(event.usage);
      });
      const parsed = toolCalls.filter((c) => c.name).map((c) => {
        let args: Record<string, unknown> = {};
        try { const value = JSON.parse(c.args || '{}') as unknown; if (value && typeof value === 'object' && !Array.isArray(value)) args = value as Record<string, unknown>; }
        catch { args = {}; }
        return { id: c.id, name: c.name, arguments: args };
      });
      return { content, reasoning: reasoning || null, usage, latencyMs: Date.now() - start, toolCalls: parsed };
    },
  };
}

function ollama({ baseUrl, fetchImpl }: AdapterOptions): ProviderAdapter {
  return {
    type: 'ollama', baseUrl,
    capabilities: () => ({ ...UNKNOWN_CAPABILITIES, stream: true }),
    async listModels(signal) {
      let response: AIHttpResponse;
      try { response = await fetchImpl(join(baseUrl, 'api/tags'), { signal }); }
      catch { throw new AIError('NETWORK', 'Ollama 모델 목록을 가져오지 못했습니다.', true); }
      if (!response.ok) throw statusError(response.status);
      const data = await response.json() as { models?: Array<{ name?: string; details?: { family?: string } }> };
      return (data.models ?? []).map((m) => String(m.name ?? '')).filter(Boolean).map((id) => discovered(id));
    },
    async chatStream(request) {
      const start = Date.now();
      let content = '';
      let usage = EMPTY_USAGE;
      let response: AIHttpResponse;
      try {
        response = await fetchImpl(join(baseUrl, 'api/chat'), {
          method: 'POST', headers: { 'content-type': 'application/json' }, signal: request.signal,
          body: JSON.stringify({
            model: request.model, stream: true,
            messages: [
              ...(request.systemPrompt ? [{ role: 'system', content: request.systemPrompt }] : []),
              ...request.messages,
            ],
          }),
        });
      } catch { throw new AIError('NETWORK', 'Ollama에 연결하지 못했습니다. 로컬 서버가 실행 중인지 확인하세요.', true); }
      if (!response.ok) throw statusError(response.status);
      await readLines(response, request, (line) => {
        const event = parseJson(line.trim());
        if (!event) return;
        const message = event.message as { content?: string } | undefined;
        if (typeof message?.content === 'string') { content += message.content; request.onDelta?.(message.content); }
        if (event.done === true) {
          usage = {
            promptTokens: typeof event.prompt_eval_count === 'number' ? event.prompt_eval_count : null,
            completionTokens: typeof event.eval_count === 'number' ? event.eval_count : null,
            totalTokens: null, cost: null,
          };
        }
      });
      return { content, reasoning: null, usage, latencyMs: Date.now() - start, toolCalls: [] };
    },
  };
}

function gemini({ baseUrl, apiKey, fetchImpl }: AdapterOptions): ProviderAdapter {
  const withKey = (path: string): string => {
    const url = new URL(join(baseUrl, path));
    if (apiKey) url.searchParams.set('key', apiKey);
    return url.toString();
  };
  return {
    type: 'gemini', baseUrl,
    capabilities: () => ({ ...UNKNOWN_CAPABILITIES, stream: true }),
    async listModels(signal) {
      let response: AIHttpResponse;
      try { response = await fetchImpl(withKey('models'), { signal }); }
      catch { throw new AIError('NETWORK', 'Gemini 모델 목록을 가져오지 못했습니다.', true); }
      if (!response.ok) throw statusError(response.status);
      const data = await response.json() as { models?: Array<{ name?: string; displayName?: string }> };
      return (data.models ?? []).map((m) => String(m.name ?? '').replace(/^models\//, '')).filter(Boolean)
        .map((id) => discovered(id, data.models?.find((m) => String(m.name ?? '').replace(/^models\//, '') === id)?.displayName));
    },
    async chatStream(request) {
      const start = Date.now();
      let content = '';
      let usage = EMPTY_USAGE;
      const url = new URL(withKey(`models/${encodeURIComponent(request.model)}:streamGenerateContent`));
      url.searchParams.set('alt', 'sse');
      let response: AIHttpResponse;
      try {
        response = await fetchImpl(url.toString(), {
          method: 'POST', headers: { 'content-type': 'application/json' }, signal: request.signal,
          body: JSON.stringify({
            contents: request.messages.map((m) => ({
              role: m.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: m.content }],
            })),
            ...(request.systemPrompt ? { systemInstruction: { parts: [{ text: request.systemPrompt }] } } : {}),
          }),
        });
      } catch { throw new AIError('NETWORK', 'Gemini 요청에 연결하지 못했습니다.', true); }
      if (!response.ok) throw statusError(response.status);
      await readLines(response, request, (line) => {
        const data = sseData(line);
        if (!data) return;
        const event = parseJson(data);
        if (!event) return;
        const parts = (event.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }> | undefined)?.[0]?.content?.parts ?? [];
        for (const part of parts) {
          if (typeof part.text === 'string') { content += part.text; request.onDelta?.(part.text); }
        }
        if (event.usageMetadata) usage = usageFrom(event.usageMetadata);
      });
      return { content, reasoning: null, usage, latencyMs: Date.now() - start, toolCalls: [] };
    },
  };
}

function claude({ baseUrl, apiKey, fetchImpl }: AdapterOptions): ProviderAdapter {
  const headers = (): Record<string, string> => ({
    'content-type': 'application/json',
    accept: 'text/event-stream',
    'anthropic-version': '2023-06-01',
    ...(apiKey ? { 'x-api-key': apiKey } : {}),
  });
  return {
    type: 'claude', baseUrl,
    capabilities: () => ({ ...UNKNOWN_CAPABILITIES, stream: true }),
    async listModels(signal) {
      let response: AIHttpResponse;
      try { response = await fetchImpl(join(baseUrl, 'models'), { headers: headers(), signal }); }
      catch { throw new AIError('NETWORK', 'Claude 모델 목록을 가져오지 못했습니다.', true); }
      if (!response.ok) throw statusError(response.status);
      const data = await response.json() as { data?: Array<{ id?: string; display_name?: string }> };
      return (data.data ?? []).map((m) => String(m.id ?? '')).filter(Boolean)
        .map((id) => discovered(id, data.data?.find((m) => String(m.id ?? '') === id)?.display_name));
    },
    async chatStream(request) {
      const start = Date.now();
      let content = '';
      let usage = EMPTY_USAGE;
      let response: AIHttpResponse;
      try {
        response = await fetchImpl(join(baseUrl, 'messages'), {
          method: 'POST', headers: headers(), signal: request.signal,
          body: JSON.stringify({
            model: request.model, stream: true, max_tokens: 4096,
            ...(request.systemPrompt ? { system: request.systemPrompt } : {}),
            messages: request.messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
          }),
        });
      } catch { throw new AIError('NETWORK', 'Claude 요청에 연결하지 못했습니다.', true); }
      if (!response.ok) throw statusError(response.status);
      await readLines(response, request, (line) => {
        const data = sseData(line);
        if (!data) return;
        const event = parseJson(data);
        if (!event) return;
        if (event.type === 'content_block_delta') {
          const delta = event.delta as { type?: string; text?: string } | undefined;
          if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
            content += delta.text; request.onDelta?.(delta.text);
          }
        }
        if (event.type === 'message_delta' && event.usage) usage = usageFrom(event.usage);
      });
      return { content, reasoning: null, usage, latencyMs: Date.now() - start, toolCalls: [] };
    },
  };
}

export function createAIAdapter(options: AdapterOptions): ProviderAdapter {
  switch (options.type) {
    case 'ollama': return ollama(options);
    case 'gemini': return gemini(options);
    case 'claude': return claude(options);
    default: return openAICompatible(options);
  }
}
