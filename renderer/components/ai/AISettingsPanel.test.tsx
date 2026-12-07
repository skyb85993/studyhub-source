// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AISettingsPanel } from './AISettingsPanel';
import type { AIProviderConfig } from '../../../shared/ai';

const configuredProvider: AIProviderConfig = {
  id: 'provider-1',
  type: 'openai',
  label: 'Study OpenAI',
  baseUrl: 'https://api.openai.com/v1',
  manualModelIds: ['local-alias'],
  taskModels: { chat: 'old-model', embedding: 'old-embedding', reasoning: null },
  enabled: true,
  hasKey: true,
  endpointScope: 'remote',
};

function installBridge(providers: AIProviderConfig[] = []) {
  const saveProvider = vi.fn().mockResolvedValue({ id: 'provider-1' });
  window.studyhub = {
    ai: {
      listProviders: vi.fn().mockResolvedValue({ items: providers }),
      saveProvider,
      listModels: vi.fn().mockResolvedValue({ items: [{ id: 'model-v2', label: 'Model version two' }] }),
    },
    settings: {
      getAll: vi.fn().mockResolvedValue({ aiLocalOnly: false, aiAllowLan: false, aiEmbeddingModel: 'bge-m3' }),
    },
  } as unknown as NonNullable<typeof window.studyhub>;
  return { saveProvider };
}

describe('AI 공급자 및 모델 설정', () => {
  afterEach(() => {
    cleanup();
    delete (window as Partial<Window>).studyhub;
  });

  it('공급자의 기본 주소로 등록하고 다른 공급자의 주소를 사용하지 않는다', async () => {
    const { saveProvider } = installBridge();
    render(<AISettingsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: '공급자 추가' }));
    fireEvent.change(screen.getByLabelText('공급자'), { target: { value: 'ollama' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(saveProvider).toHaveBeenCalledWith(expect.objectContaining({
      type: 'ollama', baseUrl: 'http://127.0.0.1:11434',
    })));
  });

  it('조회한 모델의 ID를 기본 채팅 모델로 저장하고 기존 API 키와 임베딩 설정을 보존한다', async () => {
    const { saveProvider } = installBridge([configuredProvider]);
    render(<AISettingsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Study OpenAI 설정' }));
    fireEvent.click(screen.getByRole('button', { name: '모델 불러오기' }));
    await screen.findByText('채팅 모델 입력란에서 1개 모델을 선택할 수 있습니다.');
    const field = screen.getByLabelText('기본 채팅 모델');
    const suggestions = document.getElementById(field.getAttribute('list') ?? '');
    expect(suggestions?.querySelector('option')?.value).toBe('model-v2');
    fireEvent.change(field, { target: { value: 'model-v2' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(saveProvider).toHaveBeenCalledWith(expect.objectContaining({
      id: 'provider-1',
      manualModelIds: ['local-alias'],
      taskModels: { chat: 'model-v2', embedding: 'old-embedding', reasoning: null },
    })));
    expect(saveProvider.mock.calls[0][0]).not.toHaveProperty('apiKey');
    expect(saveProvider.mock.calls[0][0]).not.toHaveProperty('clearKey');
  });
});
