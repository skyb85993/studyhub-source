/**
 * Windows 파일 특성(attributes) 기반 클라우드 자리표 판별 (GOAL-5-3 / UX-07 수정).
 *
 * 기존 구현은 PowerShell의 `Attributes.ToString()` 문자열에 `offline|recallondataaccess|
 * reparsepoint` 같은 **이름**이 포함되는지만 검사했다. 실제 OneDrive 자리표에서는
 * .NET FileAttributes 열거형에 `RECALL_ON_DATA_ACCESS`(0x00400000)가 없어 ToString()이
 * "4199968" 같은 **숫자**를 반환하므로 온라인 전용 파일을 로컬 파일로 오판한다.
 * 반대로 단순 reparse point(심볼릭 링크/점션)를 자리표로 오판하는 문제도 있다.
 *
 * 따라서 Win32 비트마스크 값을 읽어 판별한다. 특성 조회 자체는 내용을 읽지 않으므로
 * 하이드레이션(다운로드)을 유발하지 않는다.
 */
import { execFile } from 'node:child_process';

/** Win32 FILE_ATTRIBUTE_* (WinNT.h) */
export const FILE_ATTRIBUTE = {
  READONLY: 0x00000001,
  HIDDEN: 0x00000002,
  SYSTEM: 0x00000004,
  DIRECTORY: 0x00000010,
  ARCHIVE: 0x00000020,
  REPARSE_POINT: 0x00000400,
  OFFLINE: 0x00001000,
  PINNED: 0x00080000,
  UNPINNED: 0x00100000,
  RECALL_ON_OPEN: 0x00040000,
  RECALL_ON_DATA_ACCESS: 0x00400000,
} as const;

export type CloudFileState = 'online-only' | 'local' | 'unknown';

const NAME_BITS: Record<string, number> = {
  readonly: FILE_ATTRIBUTE.READONLY,
  hidden: FILE_ATTRIBUTE.HIDDEN,
  system: FILE_ATTRIBUTE.SYSTEM,
  directory: FILE_ATTRIBUTE.DIRECTORY,
  archive: FILE_ATTRIBUTE.ARCHIVE,
  reparsepoint: FILE_ATTRIBUTE.REPARSE_POINT,
  offline: FILE_ATTRIBUTE.OFFLINE,
  pinned: FILE_ATTRIBUTE.PINNED,
  unpinned: FILE_ATTRIBUTE.UNPINNED,
  recallonopen: FILE_ATTRIBUTE.RECALL_ON_OPEN,
  recallondataaccess: FILE_ATTRIBUTE.RECALL_ON_DATA_ACCESS,
  sparsefile: 0x00000200,
  compressed: 0x00000800,
  notcontentindexed: 0x00002000,
  encrypted: 0x00004000,
  temporary: 0x00000100,
  normal: 0x00000080,
  device: 0x00000040,
};

/**
 * PowerShell 출력(숫자 또는 이름 목록)을 특성 비트마스크로 변환한다.
 * 숫자는 10진수이며, names는 "Archive, Offline, RecallOnDataAccess" 형태다.
 */
export function parseFileAttributes(raw: string | null | undefined): number | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text.length === 0) return null;
  if (/^(0x[0-9a-f]+|[0-9]+)$/i.test(text)) {
    const value = Number(text);
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  let bits = 0;
  let matched = false;
  for (const token of text.split(/[,\s]+/)) {
    const bit = NAME_BITS[token.toLowerCase()];
    if (bit !== undefined) {
      bits |= bit;
      matched = true;
    }
  }
  return matched ? bits : null;
}

/**
 * 자리표 여부 판별.
 * - RECALL_ON_DATA_ACCESS / RECALL_ON_OPEN : 내용이 아직 로컬에 없음 → 온라인 전용
 * - OFFLINE + REPARSE_POINT : 구형 HSM/OneDrive 자리표
 * - 단순 REPARSE_POINT(점션/심볼릭 링크)는 자리표가 아니다.
 */
export function classifyCloudAttributes(attributes: number | null): CloudFileState {
  if (attributes === null) return 'unknown';
  const recall =
    (attributes & FILE_ATTRIBUTE.RECALL_ON_DATA_ACCESS) !== 0 ||
    (attributes & FILE_ATTRIBUTE.RECALL_ON_OPEN) !== 0 ||
    ((attributes & FILE_ATTRIBUTE.OFFLINE) !== 0 && (attributes & FILE_ATTRIBUTE.REPARSE_POINT) !== 0);
  return recall ? 'online-only' : 'local';
}

/** PowerShell로 파일 특성을 읽는다. 내용 읽기 없음 → 하이드레이션 유발 없음. */
export async function readCloudFileState(
  path: string,
  options: { timeoutMs?: number } = {},
): Promise<{ state: CloudFileState; attributes: number | null }> {
  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "& { param([string]$p) try { [int](Get-Item -LiteralPath $p -Force).Attributes } catch { '' } }",
          path,
        ],
        { timeout: options.timeoutMs ?? 4000, windowsHide: true, maxBuffer: 64 * 1024 },
        (error, out) => (error ? reject(error) : resolve(String(out))),
      );
    });
    const attributes = parseFileAttributes(stdout);
    return { state: classifyCloudAttributes(attributes), attributes };
  } catch {
    return { state: 'unknown', attributes: null };
  }
}
