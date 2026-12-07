// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StudyHubRangeTransport } from './pdf-transport';
import type { StudyHubApi } from '../../shared/ipc';

function mockRangeReader(readRange: (request: { fileId: number; start: number; end: number }) => Promise<Uint8Array>) {
  window.studyhub = { document: { readRange } } as unknown as StudyHubApi;
}

afterEach(() => {
  delete window.studyhub;
  vi.restoreAllMocks();
});

describe('StudyHubRangeTransport', () => {
  it('같은 범위를 캐시하고 worker로 보낸 배열과 캐시를 분리한다', async () => {
    const readRange = vi.fn(async ({ start, end }: { start: number; end: number }) => new Uint8Array([start, end - start]));
    mockRangeReader(readRange);
    const transport = new StudyHubRangeTransport(7, 1024);
    const publish = vi.spyOn(transport, 'onDataRange').mockImplementation(() => undefined);

    await transport.requestDataRange(10, 20);
    const first = publish.mock.calls[0][1];
    if (first) first[0] = 99;
    await transport.requestDataRange(10, 20);

    expect(readRange).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(Array.from(publish.mock.calls[1][1] ?? [])).toEqual([10, 10]);
    transport.abort();
  });

  it('진행 중인 같은 요청을 하나로 합친다', async () => {
    let release: ((bytes: Uint8Array) => void) | undefined;
    const readRange = vi.fn(() => new Promise<Uint8Array>((resolve) => { release = resolve; }));
    mockRangeReader(readRange);
    const transport = new StudyHubRangeTransport(1, 100);
    const publish = vi.spyOn(transport, 'onDataRange').mockImplementation(() => undefined);

    const first = transport.requestDataRange(0, 10);
    const second = transport.requestDataRange(0, 10);
    release?.(new Uint8Array(10));
    await Promise.all([first, second]);

    expect(readRange).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(1);
    transport.abort();
  });

  it('abort 후 완료된 읽기와 오류를 전달하지 않는다', async () => {
    let release: ((bytes: Uint8Array) => void) | undefined;
    mockRangeReader(() => new Promise<Uint8Array>((resolve) => { release = resolve; }));
    const onError = vi.fn();
    const transport = new StudyHubRangeTransport(1, 100, onError);
    const publish = vi.spyOn(transport, 'onDataRange').mockImplementation(() => undefined);

    const request = transport.requestDataRange(0, 10);
    transport.abort();
    release?.(new Uint8Array(10));
    await request;

    expect(publish).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('256KiB 초과 요청과 IPC 오류를 rejection 없이 보고한다', async () => {
    mockRangeReader(async () => { throw new Error('C:\\private\\document.pdf'); });
    const onError = vi.fn();
    const transport = new StudyHubRangeTransport(1, 1024 * 1024, onError);
    const publish = vi.spyOn(transport, 'onDataRange').mockImplementation(() => undefined);

    await transport.requestDataRange(0, 256 * 1024 + 1);
    await transport.requestDataRange(0, 10);

    expect(onError).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish.mock.calls.every((call) => call[1] === null)).toBe(true);
    transport.abort();
  });
});
