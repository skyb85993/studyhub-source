/**
 * 인덱싱 제외 규칙 (SPEC-SEARCH-012).
 * 기본 제외 폴더명 + 512MB 크기 상한 + 항상 건너뛰는 파일명.
 */

/** 디렉터리 제외 (소문자 비교) — 버전 관리/캐시/의존성 */
const EXCLUDED_DIR_NAMES = new Set([
  '.git',
  '.svn',
  '.hg',
  '.bzr',
  'node_modules',
  '__pycache__',
  '.venv',
  'venv',
  '.cache',
  'cache',
  '.next',
  '.turbo',
  '.idea',
  '.vscode',
]);

/** 항상 건너뛰는 파일명 (대소문자 무시) */
const EXCLUDED_FILE_NAMES = new Set(['thumbs.db', '.ds_store', 'desktop.ini', '.spotlight-v100']);

/** 단일 파일 크기 상한 (512MB) — SPEC-SEARCH-012 기본값 */
export const MAX_FILE_BYTES = 512 * 1024 * 1024;

export function shouldSkipDirName(name: string): boolean {
  return EXCLUDED_DIR_NAMES.has(name.toLowerCase());
}

export function shouldSkipFileName(name: string): boolean {
  return EXCLUDED_FILE_NAMES.has(name.toLowerCase());
}

export function shouldSkipBySize(size: number): boolean {
  return !Number.isFinite(size) || size < 0 || size > MAX_FILE_BYTES;
}
