/** 검색 화면 공용 포맷터 (ko-KR) */

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes.toLocaleString('ko-KR')} B`;
  const units = ['KB', 'MB', 'GB', 'TB'] as const;
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

export function formatModified(mtimeMs: number): string {
  const date = new Date(mtimeMs);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatDateShort(mtimeMs: number): string {
  const date = new Date(mtimeMs);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('ko-KR', { year: 'numeric', month: 'short', day: 'numeric' });
}

export const KIND_LABEL: Record<'document' | 'image' | 'other', string> = {
  document: '문서',
  image: '이미지',
  other: '기타',
};
