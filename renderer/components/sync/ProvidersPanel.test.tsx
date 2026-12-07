// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { ProvidersPanel } from './ProvidersPanel';

const account = {
  id: 'acct-1', provider: 'google-drive', label: 'Google Drive (모의) 계정',
  state: 'connected', scopes: ['Tasks.Read'],
  capabilities: { read: true, incremental: true, import: true, write: false as const, download: false as const },
  lastSyncAt: null, lastError: null, importedCount: 3, mock: true as const,
};
const conflict = {
  id: 'c-1', accountId: 'acct-1', externalId: 'x', localTitle: '로컬 수정본', remoteTitle: '원격 변경본',
  detectedAt: '2026-11-24T00:00:00.000Z', resolution: null,
};

function bridge(opts: { accounts?: typeof account[]; conflicts?: typeof conflict[]; real?: boolean } = {}) {
  let sessionStatus: unknown = { state: 'pending' };
  const calls = {
    invoke: vi.fn((op: string, payload?: { input: { sessionId?: string } }) => {
      if (op === 'oauth.google.start') return Promise.resolve({ sessionId: 'session-1' });
      if (op === 'oauth.google.status') return Promise.resolve(payload?.input.sessionId ? sessionStatus : null);
      throw Error(op);
    }),
    syncAccount: vi.fn(() => Promise.resolve({ accountId: 'acct-1', imported: 2, updated: 0, conflicts: 0 })),
    resolveConflict: vi.fn(() => Promise.resolve({ conflictId: 'c-1', resolution: 'local' as const })),
    disconnect: vi.fn(() => Promise.resolve({ accountId: 'acct-1', keptLocal: true })),
  };
  window.studyhub = {
    sync: {
      listProviders: () => Promise.resolve({ items: [{
        id: 'google-drive', label: 'Google Drive', scopes: ['https://www.googleapis.com/auth/drive.readonly'],
        capabilities: { read: true, incremental: true, import: true, write: false, download: false },
        connected: Boolean(opts.accounts?.length), mock: !opts.real, real: Boolean(opts.real), configured: Boolean(opts.real),
      }] }),
      listAccounts: () => Promise.resolve({ items: opts.accounts ?? [] }),
      listConflicts: () => Promise.resolve({ items: opts.conflicts ?? [] }),
      storageUsage: () => Promise.resolve({ accountId: 'acct-1', files: 0, bytes: 0 }),
      driveStorageUsage: () => Promise.resolve({ accountId: 'acct-1', files: 0, bytes: 0 }),
      downloadFile: () => Promise.resolve({ localPath: '', name: '', size: 0, sha256: '' }),
      onProgress: () => () => {},
      onOAuthComplete: () => () => {},
      ...calls,
    },
  } as unknown as NonNullable<typeof window.studyhub>;
  return {
    ...calls,
    setSessionStatus: (status: unknown) => { sessionStatus = status; },
  };
}

describe('연동 설정 패널', () => {
  afterEach(() => cleanup());

  it('세 서비스에 대해 Google 연결 버튼 하나만 제공한다', async () => {
    const calls = bridge({ real: true });
    await act(async () => { render(<ProvidersPanel />); });
    const connect = await screen.findByRole('button', { name: 'Google 서비스 연결' });
    expect(screen.getByText('Google Drive')).toBeTruthy();
    expect(screen.getByText('Gmail')).toBeTruthy();
    expect(screen.getByText('Google Calendar')).toBeTruthy();
    expect(screen.queryByText('고급 OAuth 설정')).toBeNull();
    expect(screen.queryByRole('button', { name: '연결' })).toBeNull();
    await act(async () => { connect.click(); });
    expect(calls.invoke.mock.calls.filter(([op]) => op === 'oauth.google.start')).toHaveLength(1);
    expect(screen.getByRole('status').textContent).toContain('브라우저에서 Google 권한');
    calls.setSessionStatus({ state: 'completed', connected: ['gmail'], declined: ['google-drive', 'google-calendar'] });
    await waitFor(() => expect(screen.queryByText(/브라우저에서 Google 권한/)).toBeNull());
  });

  it('빌드에 Google 설정이 없다면 실제 연결을 시작할 수 없다', async () => {
    bridge();
    await act(async () => { render(<ProvidersPanel />); });
    const connect = await screen.findByRole<HTMLButtonElement>('button', { name: 'Google 서비스 연결' });
    expect(connect.disabled).toBe(true);
    expect(screen.getByText(/이 빌드에는 Google 연결 설정이 없습니다/)).toBeTruthy();
  });

  it('OneDrive 계정에서 앱 전용 저장 사용량을 표시한다', async () => {
    const onedrive = {
      ...account, id: 'acct-1', provider: 'onedrive' as const, label: 'OneDrive',
    };
    bridge({ accounts: [onedrive] });
    await act(async () => { render(<ProvidersPanel />); });
    expect(await screen.findByText(/앱 전용 저장 사용량/)).toBeTruthy();
    expect(screen.getByText(/0개 파일 · 0\.00MB/)).toBeTruthy();
  });

  it('충돌 해결과 연결 해제 선택을 제공한다', async () => {
    const calls = bridge({ accounts: [account], conflicts: [conflict] });
    await act(async () => { render(<ProvidersPanel />); });
    expect(await screen.findByText(/로컬 수정본/)).toBeTruthy();
    expect(screen.getByText(/원격 변경본/)).toBeTruthy();
    await act(async () => { screen.getByRole('button', { name: '로컬 유지' }).click(); });
    expect(calls.resolveConflict).toHaveBeenCalledWith('c-1', 'local');
    await act(async () => { screen.getByRole('button', { name: /동기화/ }).click(); });
    expect(calls.syncAccount).toHaveBeenCalledWith('acct-1');
    await act(async () => { screen.getByRole('button', { name: /연결 해제/ }).click(); });
    expect(screen.getByText('토큰만 삭제하고 데이터 유지')).toBeTruthy();
    await act(async () => { screen.getByRole('button', { name: '토큰만 삭제하고 데이터 유지' }).click(); });
    expect(calls.disconnect).toHaveBeenCalledWith('acct-1', true);
  });
});
