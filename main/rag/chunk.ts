/** 텍스트 청크 분할 (GOAL-7-2). 결정적이며 내용 해시로 증분 갱신을 판단한다. */
import { createHash } from 'node:crypto';

export const CHUNK_SIZE = 1200;
export const CHUNK_OVERLAP = 150;

export type Chunk = { index: number; text: string; hash: string };

export function contentHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function chunkText(raw: string, size = CHUNK_SIZE, overlap = CHUNK_OVERLAP): Chunk[] {
  const text = raw.replace(/\r\n/g, '\n').trim();
  if (!text) return [];
  if (text.length <= size) return [{ index: 0, text, hash: contentHash(text) }];
  const chunks: Chunk[] = [];
  let start = 0;
  let index = 0;
  while (start < text.length) {
    let end = Math.min(start + size, text.length);
    if (end < text.length) {
      const boundary = text.lastIndexOf('\n', end);
      if (boundary > start + size / 2) end = boundary;
    }
    const part = text.slice(start, end).trim();
    if (part) chunks.push({ index: index++, text: part, hash: contentHash(part) });
    if (end >= text.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}
