// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { WorkspaceProvider } from '@/lib/workspace';
import { AIScreen } from './AIScreen';

function installBridge() {
  const set = vi.fn(() => Promise.resolve());
  window.studyhub = {
    ai: {
      listProviders: () => Promise.resolve({ items: [] }),
      listSessions: () => Promise.resolve({ items: [] }),
      listMessages: () => Promise.resolve({ items: [] }),
      createSession: () => Promise.resolve({ session: { id: 's1', title: '새 대화', systemPrompt: '', providerId: null, modelId: null, createdAt: '', updatedAt: '' } }),
      sendChat: () => Promise.resolve({ message: { id: 'm1', role: 'assistant', content: '답변', reasoning: null, createdAt: '', latencyMs: 5, usage: null } }),
      saveProvider: () => Promise.resolve({ id: 'p1' }),
      renameSession: () => Promise.resolve({ renamed: true }),
      setSystemPrompt: () => Promise.resolve({ updated: true }),
      listModels: () => Promise.resolve({ items: [] }),
      ragStatus: () => Promise.resolve({ modelId: 'bge-m3', dimensions: 0, chunks: 0, documents: 0, notes: 0, stale: 0, lastIndexedAt: null, fallback: true }),
      ragSources: () => Promise.resolve({ items: [] }),
      ragReindex: () => Promise.resolve({ phase: 'done', processed: 0, total: 0 }),
      ragCancel: () => Promise.resolve({ cancelled: true }),
      ragSearch: () => Promise.resolve({ query: '', mode: 'keyword', items: [], latencyMs: 0, insufficient: true }),
      ragSummary: () => Promise.resolve({ text: '', citations: [], result: { query: '', mode: 'keyword', items: [], latencyMs: 0, insufficient: true } }),
      agentTools: () => Promise.resolve({ items: [] }),
      agentPending: () => Promise.resolve({ items: [] }),
      agentStart: () => Promise.resolve({ text: '', toolCalls: [], approvals: [], undoContracts: [], budget: { tokensUsed: 0, tokenLimit: 4000, cost: null, costLimit: 0.5 }, stopped: 'fallback', usage: null }),
      agentApprove: () => Promise.resolve({ id: 'a', approved: true }),
      agentDeny: () => Promise.resolve({ id: 'a', approved: false }),
      agentCancel: () => Promise.resolve({ cancelled: true }),
      agentAudit: () => Promise.resolve({ items: [] }),
      agentUndo: () => Promise.resolve({ restored: true }),
      agentUndoList: () => Promise.resolve({ items: [] }),
      onLearningEvent: () => () => undefined,
      learningPlan: () => Promise.resolve({ days: [], conflicts: [], decisions: [], range: { from: '', to: '' }, unverified: false }),
      learningQuestions: () => Promise.resolve({ questions: [], sourceQuery: '', retrievedSources: 0, rejected: 0, verification: 'unverified' }),
      learningMistakes: () => Promise.resolve({ total: 0, categories: { conceptual: 0, careless: 0, 'time-management': 0, memorization: 0, unknown: 0 }, weakConcepts: [], summary: '', unverified: false }),
      learningImage: () => Promise.resolve({ capability: 'unknown', recognized: [], uncertain: [], answer: '', citations: [], processedRemotely: false, fallbackReason: '비전 미지원', unverified: true }),
      learningWorkflow: () => Promise.resolve({ workflowId: '', kind: 'weekly-plan', steps: [], plan: null, questions: null, analysis: null, undoContracts: [], stopped: 'done', message: '' }),
      learningCancel: () => Promise.resolve({ cancelled: true }),
      learningExecuteTools: () => Promise.resolve({ text: '', toolCalls: [], approvals: [], undoContracts: [], budget: { tokensUsed: 0, tokenLimit: 4000, cost: null, costLimit: 0.5 }, stopped: 'done', usage: null }),
      onProgress: () => () => {},
    },
    settings: {
      getAll: () => Promise.resolve({
        theme: 'system', onboardingDone: true, workspace: null,
        ocrAutoEnabled: false, onedriveHydrationEnabled: false, notificationsEnabled: true,
        microsoftClientId: '', microsoftTenantId: 'common', googleClientId: '', aiLocalOnly: true, aiAllowLan: false, aiEmbeddingModel: 'bge-m3',
        windowBounds: null,
      }),
      set,
    },
  } as unknown as NonNullable<typeof window.studyhub>;
  return { set };
}

describe('AI 화면', () => {
  afterEach(() => cleanup());

  it('provider가 없어도 오프라인 UI가 정상 표시된다', async () => {
    installBridge();
    await act(async () => { render(<WorkspaceProvider><AIScreen /></WorkspaceProvider>); });
    expect(await screen.findByText('AI 어시스턴트')).toBeTruthy();
    expect(screen.getByText('로컬 전용')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'AI 메시지 입력' })).toBeTruthy();
    expect((screen.getByRole('button', { name: '전송' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('고급 provider 설정은 설정 화면으로 안내한다', async () => {
    installBridge();
    await act(async () => { render(<WorkspaceProvider><AIScreen /></WorkspaceProvider>); });
    await act(async () => { screen.getByRole('button', { name: 'provider 설정' }).click(); });
    expect(screen.getByText(/API 키·엔드포인트·고급 파라미터는 설정에서 관리합니다/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '설정으로 이동' })).toBeTruthy();
  });
});
