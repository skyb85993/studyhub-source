/**
 * 임베딩 provider (GOAL-7-2). 채팅 모델과 독립적으로 설정된 모델만 사용한다.
 * 모델 자동 다운로드는 없으며 provider가 이미 제공하는 모델 ID만 요청한다.
 */
import { AIError } from '../ai/errors';
import type { AIFetch } from '../ai/providers/types';

export const EMBEDDING_BATCH_SIZE = 16;

export function createEmbeddingClient(options: {
  type: string;
  baseUrl: string;
  apiKey: string | null;
  model: string;
  fetchImpl: AIFetch;
}) {
  const { type, baseUrl, apiKey, model, fetchImpl } = options;
  if (!baseUrl) throw new AIError('AUTH_FAILED', '임베딩에 사용할 AI provider가 설정되지 않았습니다.');
  const nativeOllama = type === 'ollama';
  const url = nativeOllama
    ? `${baseUrl.replace(/\/+$/, '')}/api/embed`
    : `${baseUrl.replace(/\/+$/, '')}/embeddings`;

  async function embedBatch(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify(nativeOllama ? { model, input: texts } : { model, input: texts }),
        signal,
      });
    } catch {
      if (signal?.aborted) throw new AIError('CANCELLED', '임베딩 요청이 취소되었습니다.');
      throw new AIError('NETWORK', '임베딩 provider에 연결하지 못했습니다.', true);
    }
    if (!response.ok) {
      if (response.status === 404) throw new AIError('MODEL_NOT_FOUND', '임베딩 모델을 찾을 수 없습니다. 설정을 확인해 주세요.');
      if (response.status === 429) throw new AIError('RATE_LIMITED', '임베딩 요청 한도 초과입니다.', true);
      throw new AIError('PROVIDER_ERROR', `임베딩 요청 실패 (HTTP ${response.status})`);
    }
    const data = await response.json() as { data?: Array<{ embedding?: number[] }>; embeddings?: number[][] };
    const vectors = nativeOllama ? data.embeddings : data.data?.map((d) => d.embedding ?? []);
    if (!Array.isArray(vectors) || vectors.length !== texts.length) {
      throw new AIError('PROVIDER_ERROR', '임베딩 응답이 요청 수와 일치하지 않습니다.');
    }
    return vectors.map((v) => (Array.isArray(v) ? v : []));
  }

  return {
    model,
    async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += EMBEDDING_BATCH_SIZE) {
        if (signal?.aborted) throw new AIError('CANCELLED', '임베딩이 취소되었습니다.');
        const batch = texts.slice(i, i + EMBEDDING_BATCH_SIZE);
        out.push(...await embedBatch(batch, signal));
      }
      return out;
    },
  };
}
