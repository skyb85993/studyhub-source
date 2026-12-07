import { beforeEach, describe, expect, it, vi } from 'vitest';

const { openMock, fileHandle } = vi.hoisted(() => {
  const fileHandle = {
    read: vi.fn(async (_buffer: Buffer, _offset: number, _length: number, position: number) => {
      // 한 청크만 읽고 EOF로 종료하는 가상 파일
      return { bytesRead: position === 0 ? 8 : 0 };
    }),
    close: vi.fn(async () => undefined),
  };
  return { openMock: vi.fn(async () => fileHandle), fileHandle };
});

vi.mock('node:fs/promises', () => ({ open: openMock }));

import { HydrationError, hydrateOnlineOnlyFile } from './hydration';

const local = async () => ({ state: 'local' as const, attributes: 32 });
const online = async () => ({ state: 'online-only' as const, attributes: 4199968 });
const unknown = async () => ({ state: 'unknown' as const, attributes: null });

function options(overrides: Record<string, unknown> = {}) {
  return {
    consent: true,
    size: 1024,
    readState: vi.fn(online),
    sleep: vi.fn(async () => undefined),
    ...overrides,
  } as Parameters<typeof hydrateOnlineOnlyFile>[1];
}

describe('OneDrive 하이드레이션', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fileHandle.read.mockImplementation(async (_buffer: Buffer, _offset: number, _length: number, position: number) => ({
      bytesRead: position === 0 ? 8 : 0,
    }));
  });

  it('이미 로컬 파일이면 동의가 있어도 다운로드하지 않는다', async () => {
    await expect(hydrateOnlineOnlyFile('C:\\docs\\a.pdf', options({ readState: vi.fn(local) }))).resolves.toMatchObject({ hydrated: false, attempts: 0 });
    expect(openMock).not.toHaveBeenCalled();
  });

  it('동의하지 않았으면 온라인 전용 파일을 읽지 않는다', async () => {
    await expect(hydrateOnlineOnlyFile('C:\\docs\\a.pdf', options({ consent: false }))).rejects.toMatchObject({ code: 'ONLINE_ONLY' });
    expect(openMock).not.toHaveBeenCalled();
  });

  it('50MB 초과 파일은 다운로드하지 않는다', async () => {
    await expect(hydrateOnlineOnlyFile('C:\\docs\\big.pdf', options({ size: 50 * 1024 * 1024 + 1 }))).rejects.toMatchObject({ code: 'TOO_LARGE' });
    expect(openMock).not.toHaveBeenCalled();
  });

  it('동의 후 끝까지 읽어 하이드레이션하고 상태를 재검증한다', async () => {
    const readState = vi.fn<() => Promise<{ state: 'online-only' | 'local' | 'unknown'; attributes: number | null }>>()
      .mockResolvedValueOnce({ state: 'online-only', attributes: 4199968 })
      .mockResolvedValueOnce({ state: 'local', attributes: 32 });
    const result = await hydrateOnlineOnlyFile('C:\\docs\\a.pdf', options({ readState }));
    expect(result).toMatchObject({ hydrated: true, attempts: 1 });
    expect(openMock).toHaveBeenCalledWith('C:\\docs\\a.pdf', 'r');
    expect(readState).toHaveBeenCalledTimes(2);
  });

  it('다운로드 후에도 온라인 전용이면 최대 3회 재시도 후 실패한다', async () => {
    const sleep = vi.fn(async () => undefined);
    const promise = hydrateOnlineOnlyFile('C:\\docs\\a.pdf', options({ sleep }));
    await expect(promise).rejects.toMatchObject({ code: 'STILL_ONLINE_ONLY' });
    expect(openMock).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('상태 확인이 불가하면 읽기 전에 중단한다 (fail-closed)', async () => {
    await expect(hydrateOnlineOnlyFile('C:\\docs\\a.pdf', options({ readState: vi.fn(unknown) }))).rejects.toMatchObject({ code: 'CHECK_FAILED' });
    expect(openMock).not.toHaveBeenCalled();
  });

  it('취소 신호가 있으면 다운로드를 중단한다', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(hydrateOnlineOnlyFile('C:\\docs\\a.pdf', options({ signal: controller.signal }))).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(openMock).not.toHaveBeenCalled();
  });

  it('오프라인/로그아웃 오류를 구분된 코드로 반환한다', () => {
    expect(new HydrationError('OFFLINE').message).toContain('오프라인');
    expect(new HydrationError('SIGNED_OUT').message).toContain('로그인');
    expect(new HydrationError('PAUSED').message).toContain('일시정지');
  });
});
