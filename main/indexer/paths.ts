/**
 * 인덱싱 경로 규칙 (SPEC-SEARCH-001/012).
 * - Windows 기준 대소문자 무시 키, 표준화된 절대 경로
 * - 드라이브 루트/시스템 폴더는 명시적 동의 없이 인덱싱하지 않는다
 * - 안전 검사만 수행하며 파일 내용은 절대 열지 않는다
 */
import { resolve, normalize, extname, basename, parse } from 'node:path';
import { SEARCH_PATH_MAX } from '../../shared/ipc';

/**  Windows 시스템 폴더는 선택할 수 없다 (사용자 폴더 데이터만) */
const BLOCKED_PREFIXES = [
  'c:\\windows',
  'c:\\program files',
  'c:\\program files (x86)',
  'c:\\programdata',
  'c:\\$recycle.bin',
  'c:\\system volume information',
  'c:\\recovery',
];

export function toPathKey(p: string): string {
  return normalize(p).replace(/\\+$/g, '').toLowerCase();
}

export function normalizePath(p: string): string {
  const resolved = normalize(resolve(p));
  // 후행 구분자 제거 (루트 제외)
  return resolved.replace(/([/\\])+$/g, '') || parse(resolved).root;
}

/** 사용자 선택 루트를 검증한다. 실패 시 한국어 사유를 반환한다. */
export function validateRootPath(input: string): { ok: true; path: string } | { ok: false; reason: string } {
  if (typeof input !== 'string' || input.length === 0 || input.length > SEARCH_PATH_MAX) {
    return { ok: false, reason: '경로가 올바르지 않습니다.' };
  }
  const path = normalizePath(input);
  const key = toPathKey(path);

  // 드라이브 루트(전체 C:\\ 등) 금지 — "전체 드라이브 동의 없이 스캔" 방지
  const root = parse(path).root;
  if (key === toPathKey(root)) {
    return { ok: false, reason: '드라이브 전체는 인덱싱할 수 없습니다. 하위 폴더를 선택해 주세요.' };
  }
  for (const prefix of BLOCKED_PREFIXES) {
    if (key === prefix || key.startsWith(prefix + '\\')) {
      return { ok: false, reason: '시스템 폴더는 인덱싱할 수 없습니다.' };
    }
  }
  return { ok: true, path };
}

/** child가 parent 안에 포함되는지 (재파스 포인트 탈출 감지용) */
export function isInsideRoot(rootKey: string, childKey: string): boolean {
  return childKey === rootKey || childKey.startsWith(rootKey + '\\') || childKey.startsWith(rootKey + '/');
}

export function splitFileName(name: string): { ext: string; base: string } {
  const ext = extname(name).toLowerCase();
  return { ext, base: basename(name, extname(name)) };
}

/** 색인 키 — watch 이벤트에서 경로 비교용 */
export { normalizePath as normalizeForIndex };
