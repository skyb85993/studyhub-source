/** AI provider/세션/메시지 저장소 (GOAL-7-1). 자격증명은 이 계층에 존재하지 않는다. */
import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { AIProviderConfig, AIProviderType, ChatMessage, ChatSession } from '../../shared/ai';
import { SyncError } from '../sync/errors';
import { classifyEndpoint } from './endpoint';

type AnyRow = Record<string, unknown>;
function parse<T>(raw: unknown, fallback: T): T {
  try { return JSON.parse(String(raw)) as T; } catch { return fallback; }
}

export function createAIStore(db: Database.Database) {
  function listProviders(): AIProviderConfig[] {
    const rows = db.prepare('SELECT * FROM ai_providers ORDER BY created_at').all() as AnyRow[];
    return rows.map((r) => ({
      id: String(r.id), type: String(r.type) as AIProviderType, label: String(r.label),
      baseUrl: String(r.base_url),
      manualModelIds: parse<string[]>(r.manual_model_ids, []),
      taskModels: parse<AIProviderConfig['taskModels']>(r.task_models, { chat: null, embedding: null, reasoning: null }),
      enabled: Number(r.enabled ?? 0) === 1,
      hasKey: false, // manager가 자격증명 저장소에서 별도 계산
      endpointScope: classifyEndpoint(String(r.base_url)),
    }));
  }
  function getProvider(id: string): AIProviderConfig | null {
    return listProviders().find((p) => p.id === id) ?? null;
  }
  function saveProvider(input: {
    id?: string; type: AIProviderType; label: string; baseUrl: string;
    manualModelIds: string[]; taskModels: AIProviderConfig['taskModels']; enabled: boolean;
  }): string {
    const id = input.id ?? randomUUID();
    const existing = db.prepare('SELECT id FROM ai_providers WHERE id = ?').get(id);
    if (existing) {
      db.prepare(`UPDATE ai_providers SET type=?, label=?, base_url=?, manual_model_ids=?, task_models=?, enabled=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`)
        .run(input.type, input.label, input.baseUrl, JSON.stringify(input.manualModelIds), JSON.stringify(input.taskModels), input.enabled ? 1 : 0, id);
    } else {
      db.prepare(`INSERT INTO ai_providers (id, type, label, base_url, manual_model_ids, task_models, enabled)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, input.type, input.label, input.baseUrl,
        JSON.stringify(input.manualModelIds), JSON.stringify(input.taskModels), input.enabled ? 1 : 0);
    }
    return id;
  }
  function removeProvider(id: string): void {
    db.transaction(() => {
      db.prepare('UPDATE ai_sessions SET provider_id = NULL WHERE provider_id = ?').run(id);
      db.prepare('DELETE FROM ai_providers WHERE id = ?').run(id);
    })();
  }

  function listSessions(): ChatSession[] {
    const rows = db.prepare('SELECT * FROM ai_sessions WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 100').all() as AnyRow[];
    return rows.map((r) => ({
      id: String(r.id), title: String(r.title), systemPrompt: String(r.system_prompt ?? ''),
      providerId: r.provider_id === null || r.provider_id === undefined ? null : String(r.provider_id),
      modelId: r.model_id === null || r.model_id === undefined ? null : String(r.model_id),
      createdAt: String(r.created_at), updatedAt: String(r.updated_at),
    }));
  }
  function getSession(id: string): ChatSession | null {
    const row = db.prepare('SELECT * FROM ai_sessions WHERE id = ? AND deleted_at IS NULL').get(id) as AnyRow | undefined;
    if (!row) return null;
    return {
      id: String(row.id), title: String(row.title), systemPrompt: String(row.system_prompt ?? ''),
      providerId: row.provider_id === null || row.provider_id === undefined ? null : String(row.provider_id),
      modelId: row.model_id === null || row.model_id === undefined ? null : String(row.model_id),
      createdAt: String(row.created_at), updatedAt: String(row.updated_at),
    };
  }
  function createSession(input: { title?: string; systemPrompt?: string; providerId?: string | null; modelId?: string | null }): ChatSession {
    const id = randomUUID();
    db.prepare(`INSERT INTO ai_sessions (id, title, system_prompt, provider_id, model_id) VALUES (?, ?, ?, ?, ?)`)
      .run(id, (input.title ?? '새 대화').slice(0, 300), input.systemPrompt ?? '', input.providerId ?? null, input.modelId ?? null);
    return getSession(id)!;
  }
  function renameSession(id: string, title: string): void {
    db.prepare("UPDATE ai_sessions SET title = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND deleted_at IS NULL").run(title.slice(0, 300), id);
  }
  function deleteSession(id: string): void {
    db.prepare("UPDATE ai_sessions SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND deleted_at IS NULL").run(id);
  }
  function setSystemPrompt(id: string, prompt: string): void {
    db.prepare("UPDATE ai_sessions SET system_prompt = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND deleted_at IS NULL")
      .run(prompt.slice(0, 8000), id);
  }
  function setSessionModel(id: string, providerId: string | null, modelId: string | null): void {
    db.prepare("UPDATE ai_sessions SET provider_id = ?, model_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
      .run(providerId, modelId, id);
  }
  function listMessages(sessionId: string, limit = 200): ChatMessage[] {
    const rows = db.prepare('SELECT * FROM ai_messages WHERE session_id = ? ORDER BY id DESC LIMIT ?').all(sessionId, Math.min(limit, 500)) as AnyRow[];
    return rows.reverse().map((r) => ({
      id: String(r.id), role: String(r.role) as ChatMessage['role'], content: String(r.content ?? ''),
      reasoning: r.reasoning === null || r.reasoning === undefined ? null : String(r.reasoning),
      latencyMs: r.latency_ms === null || r.latency_ms === undefined ? null : Number(r.latency_ms),
      usage: parse<ChatMessage['usage']>(r.usage, null),
      citations: parse<ChatMessage['citations']>(r.citations, undefined),
      createdAt: String(r.created_at),
    }));
  }
  function addMessage(sessionId: string, message: Omit<ChatMessage, 'id' | 'createdAt'>): ChatMessage {
    const result = db.prepare(`INSERT INTO ai_messages (session_id, role, content, reasoning, usage, latency_ms, citations)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(sessionId, message.role, message.content, message.reasoning ?? null,
      message.usage ? JSON.stringify(message.usage) : null, message.latencyMs ?? null,
      message.citations ? JSON.stringify(message.citations) : null);
    const row = db.prepare('SELECT * FROM ai_messages WHERE id = ?').get(Number(result.lastInsertRowid)) as AnyRow;
    return {
      id: String(row.id), role: String(row.role) as ChatMessage['role'], content: String(row.content ?? ''),
      reasoning: row.reasoning === null || row.reasoning === undefined ? null : String(row.reasoning),
      latencyMs: row.latency_ms === null || row.latency_ms === undefined ? null : Number(row.latency_ms),
      usage: parse<ChatMessage['usage']>(row.usage, null),
      citations: parse<ChatMessage['citations']>(row.citations, undefined),
      createdAt: String(row.created_at),
    };
  }
  function touchSession(id: string): void {
    db.prepare("UPDATE ai_sessions SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(id);
  }

  return {
    listProviders, getProvider, saveProvider, removeProvider,
    listSessions, getSession, createSession, renameSession, deleteSession, setSessionModel, setSystemPrompt,
    listMessages, addMessage, touchSession,
  };
}

export type AIStore = ReturnType<typeof createAIStore>;
export function requireProvider(store: AIStore, id: string) {
  const provider = store.getProvider(id);
  if (!provider) throw new SyncError('NOT_FOUND', 'AI provider 설정을 찾을 수 없습니다.');
  return provider;
}
