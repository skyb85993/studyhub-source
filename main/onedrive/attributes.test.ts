import { describe, expect, it, vi } from 'vitest';

const { execFileMock } = vi.hoisted(() => ({ execFileMock: vi.fn() }));
vi.mock('node:child_process', () => ({ execFile: execFileMock }));

import {
  FILE_ATTRIBUTE,
  classifyCloudAttributes,
  parseFileAttributes,
  readCloudFileState,
} from './attributes';

describe('OneDrive 자리표 특성 판별', () => {
  it('PowerShell이 숫자로 반환하는 실제 OneDrive 자리표를 인식한다', () => {
    // 실제 환경에서 (Get-Item).Attributes.ToString()이 "4199968"으로 반환됨을 확인함.
    const bits = parseFileAttributes('4199968');
    expect(bits).toBe(4199968);
    expect(classifyCloudAttributes(bits)).toBe('online-only');
  });

  it('이름 목록과 16진수도 해석한다', () => {
    expect(classifyCloudAttributes(parseFileAttributes('Archive, Offline, RecallOnDataAccess'))).toBe('online-only');
    expect(classifyCloudAttributes(parseFileAttributes('0x00400020'))).toBe('online-only');
  });

  it('단순 reparse point(점션/심볼릭 링크)는 자리표가 아니다', () => {
    const bits = parseFileAttributes('Archive, ReparsePoint');
    expect(bits! & FILE_ATTRIBUTE.REPARSE_POINT).not.toBe(0);
    expect(classifyCloudAttributes(bits)).toBe('local');
  });

  it('하이드레이션된 파일(offline/recall 해제, reparse 유지)은 로컬로 판별한다', () => {
    expect(classifyCloudAttributes(parseFileAttributes('Archive, ReparsePoint, Unpinned'))).toBe('local');
  });

  it('조회 실패/빈 응답은 unknown으로 구분한다', async () => {
    execFileMock.mockImplementationOnce((_cmd: string, _args: string[], _opts: unknown, cb: (e: Error | null, r?: { stdout: string; stderr: string }) => void) => {
      cb(new Error('boom'));
    });
    await expect(readCloudFileState('C:\\missing')).resolves.toMatchObject({ state: 'unknown', attributes: null });
    expect(classifyCloudAttributes(null)).toBe('unknown');
  });

  it('조회는 파일 내용을 읽지 않는다 (powershell 특성 조회만 호출)', async () => {
    execFileMock.mockImplementationOnce((...call: unknown[]) => {
      const cb = call[call.length - 1] as (e: Error | null, stdout?: string, stderr?: string) => void;
      cb(null, '32\r\n', '');
    });
    await expect(readCloudFileState('C:\\local\\file.pdf')).resolves.toMatchObject({ state: 'local', attributes: 32 });
    expect(execFileMock).toHaveBeenCalledTimes(1);
  });
});
