/** SSE/JSONL 공통 스트림 판독기 (GOAL-7-1). 응답 크기와 라인 수를 제한한다. */
import { AIError } from '../errors';
import type { ChatRequest, AIHttpResponse } from './types';

const MAX_STREAM_BYTES = 2 * 1024 * 1024;
const MAX_LINES = 20_000;

export async function readLines(
  response: AIHttpResponse,
  request: ChatRequest,
  onLine: (line: string) => void,
): Promise<void> {
  if (!response.body) {
    const text = await response.text();
    for (const line of text.split(/\r?\n/)) onLine(line);
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let total = 0;
  let lines = 0;
  try {
    for (;;) {
      if (request.signal?.aborted) throw new AIError('CANCELLED', '응답 수신이 취소되었습니다.');
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_STREAM_BYTES) throw new AIError('TOO_LARGE', 'AI 응답 크기 한도를 초과했습니다.');
      buffer += decoder.decode(value, { stream: true });
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        const line = buffer.slice(0, index).replace(/\r$/, '');
        buffer = buffer.slice(index + 1);
        lines += 1;
        if (lines > MAX_LINES) throw new AIError('TOO_LARGE', 'AI 응답 라인 수 한도를 초과했습니다.');
        onLine(line);
        index = buffer.indexOf('\n');
      }
    }
    if (buffer.trim()) onLine(buffer);
  } finally {
    try { reader.cancel(); } catch { /* 이미 종료됨 */ }
  }
}

export function sseData(line: string): string | null {
  if (!line.startsWith('data:')) return null;
  const value = line.slice(5).trim();
  return value.length > 0 && value !== '[DONE]' ? value : null;
}

export function parseJson(line: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(line) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}
