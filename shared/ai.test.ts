import { describe, expect, it } from 'vitest';
import { AI_INPUT_OPERATIONS, AI_OPERATIONS, isProviderType, parseAIInvoke } from './ai';

describe('AI 공용 계약', () => {
  it('op 화이트리스트와 입력 envelope를 검증한다', () => {
    for (const op of AI_OPERATIONS) {
      const request = AI_INPUT_OPERATIONS.has(op) ? { op, payload: { input: {} } } : { op };
      expect(parseAIInvoke(request).op).toBe(op);
    }
    expect(() => parseAIInvoke({ op: 'chat.send' })).toThrow();
    expect(() => parseAIInvoke({ op: 'providers.drop' })).toThrow();
    expect(() => parseAIInvoke(null)).toThrow();
  });

  it('provider 타입을 검증한다', () => {
    expect(isProviderType('lmstudio')).toBe(true);
    expect(isProviderType('openai-compatible')).toBe(true);
    expect(isProviderType('dropbox')).toBe(false);
  });
});
