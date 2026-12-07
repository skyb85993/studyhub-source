import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/database';
import { createCredentialStore, type SafeStorageLike } from '../credentials';
import { createAIManager, type AIManager } from './manager';
import { classifyEndpoint } from './endpoint';
import type { AIHttpResponse, AIFetch } from './providers/types';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) { try { rmSync(d, { recursive: true, force: true }); } catch { /* 잠금 허용 */ } } });

function sseResponse(chunks: string[], status = 200): AIHttpResponse {
  const encoder = new TextEncoder();
  return {
    ok: status >= 200 && status < 300, status,
    json: async () => ({}), text: async () => chunks.join('\n'),
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk + '\n'));
        controller.close();
      },
    }),
  };
}

async function fixture(options: { localOnly?: boolean; allowLan?: boolean; fetchImpl?: AIFetch; onProgress?: (s: string, e: unknown) => void; sleep?: (ms: number) => Promise<void> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'studyhub-ai-'));
  dirs.push(dir);
  const db = await openDatabase({ path: join(dir, 'test.db'), backupDir: join(dir, 'backups') });
  const credentialPath = join(dir, 'credentials.enc.json');
  const safeStorage: SafeStorageLike = {
    isEncryptionAvailable: () => true,
    encryptString: (p) => Buffer.from(`enc:${Buffer.from(p).toString('base64')}`),
    decryptString: (b) => Buffer.from(b.toString().slice(4), 'base64').toString(),
  };
  const credentialStore = createCredentialStore({ safeStorage, filePath: credentialPath });
  let localOnly = options.localOnly ?? true;
  let allowLan = options.allowLan ?? false;
  const events: Array<{ sessionId: string; event: unknown }> = [];
  const manager = createAIManager({
    db, credentialStore,
    getLocalOnly: () => localOnly,
    getAllowLan: () => allowLan,
    fetchImpl: options.fetchImpl,
    sleep: options.sleep,
    onProgress: (sessionId, event) => {
      events.push({ sessionId, event });
      options.onProgress?.(sessionId, event);
    },
  });
  const setLocalOnly = (value: boolean) => { localOnly = value; };
  const setAllowLan = (value: boolean) => { allowLan = value; };
  return { db, manager, credentialPath, events, setLocalOnly, setAllowLan };
}

async function saveLocal(manager: AIManager, overrides: Record<string, unknown> = {}) {
  return manager.invoke({ op: 'providers.save', payload: { input: {
    type: 'openai-compatible', label: '로컬 모의', baseUrl: 'http://127.0.0.1:1234/v1',
    manualModelIds: ['manual-model'], enabled: true, ...overrides,
  } } }) as Promise<{ id: string }>;
}

describe('AI endpoint 분류', () => {
  it('localhost/LAN/remote를 구분하고 원격 HTTP를 거부한다', () => {
    expect(classifyEndpoint('http://127.0.0.1:1234/v1')).toBe('localhost');
    expect(classifyEndpoint('http://192.168.0.10:11434')).toBe('lan');
    expect(classifyEndpoint('https://api.openai.com/v1')).toBe('remote');
    expect(() => classifyEndpoint('file:///etc/passwd')).toThrow();
  });
});

describe('AI 매니저', () => {
  it('provider 없이도 세션/메시지 조회가 동작한다(오프라인 코어)', async () => {
    const { manager, events } = await fixture({ fetchImpl: vi.fn() });
    const providers = await manager.invoke({ op: 'providers.list' }) as { items: unknown[] };
    expect(providers.items).toEqual([]);
    const created = await manager.invoke({ op: 'sessions.create', payload: { input: { title: '오프라인' } } }) as { session: { id: string } };
    const list = await manager.invoke({ op: 'sessions.list' }) as { items: unknown[] };
    expect(list.items).toHaveLength(1);
    const messages = await manager.invoke({ op: 'messages.list', payload: { input: { sessionId: created.session.id } } }) as { items: unknown[] };
    expect(messages.items).toEqual([]);
    expect(events).toHaveLength(0);
    manager.dispose();
  });

  it('API 키는 암호화 저장되고 렌더러 응답/로그에 노출되지 않는다', async () => {
    const { manager, credentialPath } = await fixture();
    const saved = await saveLocal(manager, { apiKey: 'SUPER_SECRET_KEY' });
    const raw = readFileSync(credentialPath, 'utf8');
    expect(raw).not.toContain('SUPER_SECRET_KEY');
    expect(raw).toContain('"ct"');
    const providers = await manager.invoke({ op: 'providers.list' }) as { items: Array<{ hasKey: boolean }> };
    expect(providers.items[0].hasKey).toBe(true);
    expect(JSON.stringify(providers)).not.toContain('SUPER_SECRET_KEY');
    await manager.invoke({ op: 'providers.remove', payload: { input: { id: saved.id } } });
    expect(readFileSync(credentialPath, 'utf8')).not.toContain('ai.');
    manager.dispose();
  });

  it('스트리밍 응답을 저장하고 delta/reasoning/usage 이벤트를 전달한다', async () => {
    const chunks = [
      'data: {"choices":[{"delta":{"content":"안녕"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"하세요","reasoning_content":"생각"}}]}\n\n',
      'data: {"choices":[] ,"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}\n\n',
      'data: [DONE]\n\n',
    ];
    const { manager, events } = await fixture({ fetchImpl: async () => sseResponse(chunks) });
    const saved = await saveLocal(manager);
    const session = await manager.invoke({ op: 'sessions.create', payload: { input: { providerId: saved.id, modelId: 'mock-model' } } }) as { session: { id: string } };
    const result = await manager.invoke({ op: 'chat.send', payload: { input: { sessionId: session.session.id, text: '안녕?', consentRemote: false } } }) as { message: { content: string; reasoning: string | null; usage: { totalTokens: number | null } } };
    expect(result.message.content).toBe('안녕하세요');
    expect(result.message.reasoning).toBe('생각');
    expect(result.message.usage.totalTokens).toBe(5);
    const deltas = events.filter((e) => (e.event as { type: string }).type === 'delta');
    expect(deltas).toHaveLength(2);
    const messages = await manager.invoke({ op: 'messages.list', payload: { input: { sessionId: session.session.id } } }) as { items: Array<{ role: string; content: string }> };
    expect(messages.items.map((m) => m.role)).toEqual(['user', 'assistant']);
    manager.dispose();
  });

  it('일시적 429는 백오프로 재시도하고, 취소는 스트림을 중단한다', async () => {
    let calls = 0;
    const sleep = vi.fn(async () => undefined);
    const { manager } = await fixture({
      sleep,
      fetchImpl: async () => {
        calls += 1;
        return calls === 1
          ? sseResponse([], 429)
          : sseResponse(['data: {"choices":[{"delta":{"content":"복구"}}]}\n\n', 'data: [DONE]\n\n']);
      },
    });
    const saved = await saveLocal(manager);
    const session = await manager.invoke({ op: 'sessions.create', payload: { input: { providerId: saved.id, modelId: 'm' } } }) as { session: { id: string } };
    const result = await manager.invoke({ op: 'chat.send', payload: { input: { sessionId: session.session.id, text: '재시도' } } }) as { message: { content: string } };
    expect(result.message.content).toBe('복구');
    expect(calls).toBe(2);
    expect(sleep).toHaveBeenCalledTimes(1);

    const cancelled = await fixture({
      fetchImpl: async () => sseResponse(['data: {"choices":[{"delta":{"content":"x"}}]}\n\n']),
    });
    const cSaved = await saveLocal(cancelled.manager);
    const cSession = await cancelled.manager.invoke({ op: 'sessions.create', payload: { input: { providerId: cSaved.id, modelId: 'm' } } }) as { session: { id: string } };
    await cancelled.manager.invoke({ op: 'chat.cancel', payload: { input: { sessionId: cSession.session.id } } });
    await expect(cancelled.manager.invoke({ op: 'chat.send', payload: { input: { sessionId: cSession.session.id, text: '취소' } } }))
      .rejects.toMatchObject({ code: 'CANCELLED' });
    cancelled.manager.dispose();
    manager.dispose();
  });

  it('로컬 전용 모드는 원격 AI 호출과 모델 목록을 차단하고, 동의 후에만 허용한다', async () => {
    const fetchImpl = vi.fn(async () => sseResponse(['{"data":[]}']));
    const { manager, setLocalOnly } = await fixture({ localOnly: true, fetchImpl });
    const saved = await saveLocal(manager, { baseUrl: 'https://api.openai.com/v1' });
    await expect(manager.invoke({ op: 'providers.test', payload: { input: { id: saved.id } } }))
      .rejects.toMatchObject({ code: 'AUTH_FAILED' });
    expect(fetchImpl).not.toHaveBeenCalled();
    setLocalOnly(false);
    const session = await manager.invoke({ op: 'sessions.create', payload: { input: { providerId: saved.id, modelId: 'm' } } }) as { session: { id: string } };
    await expect(manager.invoke({ op: 'chat.send', payload: { input: { sessionId: session.session.id, text: '비밀' } } }))
      .rejects.toMatchObject({ code: 'AUTH_FAILED' });
    expect(fetchImpl).not.toHaveBeenCalled();
    manager.dispose();
  });

  it('세션 이름과 시스템 프롬프트가 저장된다', async () => {
    const { manager } = await fixture();
    const created = await manager.invoke({ op: 'sessions.create', payload: { input: { title: '초안', systemPrompt: '기본 지시' } } }) as { session: { id: string } };
    await manager.invoke({ op: 'sessions.rename', payload: { input: { id: created.session.id, title: '수정된 제목' } } });
    await manager.invoke({ op: 'sessions.setSystemPrompt', payload: { input: { sessionId: created.session.id, systemPrompt: '새 시스템 지시' } } });
    const sessions = await manager.invoke({ op: 'sessions.list' }) as { items: Array<{ title: string; systemPrompt: string }> };
    expect(sessions.items[0]).toMatchObject({ title: '수정된 제목', systemPrompt: '새 시스템 지시' });
    manager.dispose();
  });

  it('LAN endpoint는 명시 승인과 전송 동의가 모두 있어야 호출된다', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [] }), text: async () => '{}' }));
    const { manager, setLocalOnly, setAllowLan } = await fixture({ allowLan: false, fetchImpl });
    const saved = await saveLocal(manager, { baseUrl: 'http://192.168.0.10:11434/v1' });
    setLocalOnly(false);
    await expect(manager.invoke({ op: 'providers.test', payload: { input: { id: saved.id } } }))
      .rejects.toMatchObject({ code: 'AUTH_FAILED' });
    expect(fetchImpl).not.toHaveBeenCalled();
    setAllowLan(true);
    await expect(manager.invoke({ op: 'providers.test', payload: { input: { id: saved.id } } })).resolves.toMatchObject({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const session = await manager.invoke({ op: 'sessions.create', payload: { input: { providerId: saved.id, modelId: 'm' } } }) as { session: { id: string } };
    await expect(manager.invoke({ op: 'chat.send', payload: { input: { sessionId: session.session.id, text: '비밀' } } }))
      .rejects.toMatchObject({ code: 'AUTH_FAILED' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    manager.dispose();
  });

  it('로컬 전용 모드에서 RAG 요청은 원격 AI 호출 없이 차단된다', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '{}' }));
    const { manager } = await fixture({ localOnly: true, fetchImpl });
    const saved = await saveLocal(manager, { baseUrl: 'https://api.openai.com/v1' });
    await manager.invoke({ op: 'sessions.create', payload: { input: { providerId: saved.id, modelId: 'm' } } });
    await expect(manager.invoke({ op: 'rag.reindex' })).rejects.toThrow();
    await expect(manager.invoke({ op: 'rag.search', payload: { input: { query: '비밀 문서 내용' } } }))
      .rejects.toThrow();
    await expect(manager.invoke({ op: 'rag.summary', payload: { input: { query: '비밀 문서 요약' } } }))
      .rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
    manager.dispose();
  });

  it('학습 계획/오답 분석/이미지 폴백/주간 워크플로를 기존 서비스로 제공한다', async () => {
    const { manager, events, db } = await fixture();
    const plan = await manager.invoke({ op: 'learning.plan', payload: { input: { sessionId: 'learning', days: 3 } } }) as { days: unknown[]; conflicts: unknown[] };
    expect(plan.days).toHaveLength(3);
    const analysis = await manager.invoke({ op: 'learning.mistakes', payload: { input: { sessionId: 'learning' } } }) as { total: number };
    expect(analysis.total).toBe(0);
    const image = await manager.invoke({ op: 'learning.image', payload: { input: {
      sessionId: 'learning', fileName: 'q.png', mime: 'image/png', size: 100,
    } } }) as { capability: string; fallbackReason: string; processedRemotely: boolean };
    expect(image.capability).toBe('unknown');
    expect(image.fallbackReason).toContain('텍스트');
    expect(image.processedRemotely).toBe(false);
    const workflow = await manager.invoke({ op: 'learning.workflow', payload: { input: {
      sessionId: 'learning', kind: 'weekly-plan', days: 2,
    } } }) as { stopped: string; steps: unknown[] };
    expect(workflow.stopped).toBe('done');
    expect(workflow.steps.length).toBeGreaterThan(0);
    expect(events.some((e) => {
      const event = e.event as { type?: string };
      return event?.type === 'learning';
    })).toBe(true);
    expect(db).toBeTruthy();
    manager.dispose();
  });

  it('로컬 전용 모드에서 원격 학습 요청은 외부 호출 없이 차단된다', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '{}' }));
    const { manager } = await fixture({ localOnly: true, fetchImpl });
    await saveLocal(manager, { baseUrl: 'https://api.openai.com/v1' });
    await expect(manager.invoke({ op: 'learning.questions', payload: { input: {
      sessionId: 'learning', query: '비밀 자료', kind: 'multiple-choice', difficulty: 'medium', count: 3,
    } } })).rejects.toThrow();
    const workflow = await manager.invoke({ op: 'learning.workflow', payload: { input: {
      sessionId: 'learning', kind: 'exam-prep', query: '비밀 자료', consentRemote: false,
    } } }) as { stopped: string; message: string; questions: unknown };
    expect(workflow.stopped).toBe('error'); // 부분 실패는 오류 상태로 보고하고 성공을 주장하지 않는다
    expect(workflow.questions).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    manager.dispose();
  });

  it('사용자에게는 테스트 도구가 아닌 프로덕션 도구만 노출된다', async () => {
    const { manager } = await fixture();
    const result = await manager.invoke({ op: 'agent.tools' }) as { items: Array<{ name: string; risk: string; description: string }> };
    expect(result.items.length).toBeGreaterThanOrEqual(30);
    expect(result.items.every((t) => !t.name.startsWith('test.'))).toBe(true);
    expect(result.items.some((t) => t.name === 'tasks.create' && t.risk === 'R1')).toBe(true);
    expect(result.items.some((t) => t.name === 'search.rag' && t.risk === 'R0')).toBe(true);
    expect(result.items.every((t) => t.risk !== 'R3')).toBe(true);
    expect(result.items.every((t) => t.description.length > 0)).toBe(true);
    manager.dispose();
  });

  it('로컬 전용 모드에서 에이전트 실행은 원격 AI 호출 없이 차단된다', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '{}' }));
    const { manager } = await fixture({ localOnly: true, fetchImpl });
    const saved = await saveLocal(manager, { baseUrl: 'https://api.openai.com/v1' });
    const session = await manager.invoke({ op: 'sessions.create', payload: { input: { providerId: saved.id, modelId: 'm' } } }) as { session: { id: string } };
    await expect(manager.invoke({ op: 'agent.start', payload: {
      input: { sessionId: session.session.id, prompt: '비밀 데이터로 도구 실행' },
    } })).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
    manager.dispose();
  });

  it('capability는 공급자가 명시하지 않으면 unknown으로 표시된다', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true, status: 200, json: async () => ({ data: [{ id: 'gpt-like' }] }), text: async () => '{}',
    }));
    const { manager, setLocalOnly } = await fixture({ localOnly: false, fetchImpl });
    const saved = await saveLocal(manager, { baseUrl: 'https://api.openai.com/v1' });
    const result = await manager.invoke({ op: 'providers.models', payload: { input: { id: saved.id } } }) as { items: Array<{ discovered: boolean; capabilities: { vision: string; toolCalling: string } }> };
    expect(result.items[0].discovered).toBe(true);
    expect(result.items[0].capabilities.vision).toBe('unknown');
    expect(result.items[0].capabilities.toolCalling).toBe('unknown');
    void setLocalOnly;
    manager.dispose();
  });
});
