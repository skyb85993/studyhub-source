/**
 * 이미지 기반 학습 (GOAL-7-5) — 비전 지원 여부를 먼저 확인하고,
 * 지원하지 않으면 명확한 텍스트 폴백을 반환한다. 승인 없이 원격으로 이미지를 보내지 않는다.
 */
import type { ImageAnalysis, ImageObservation } from '../../shared/learning';
import type { ModelCapabilities } from '../../shared/ai';
import type { RagCitation } from '../../shared/rag';

export type ImageRequest = {
  capabilities: ModelCapabilities | null;
  localOnly: boolean;
  endpointScope: 'localhost' | 'lan' | 'remote';
  consentRemote: boolean;
  fileName: string;
  mime: string;
  size: number;
  /** 비전 호출 어댑터 — 지원 모델이 연결된 경우에만 주입한다 */
  callVision?: (input: {
    fileName: string; mime: string; size: number; prompt: string;
  }) => Promise<{ recognized: Array<{ text: string; uncertain?: boolean }>; answer: string; citations: RagCitation[] }>;
};

const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function detection(capabilities: ModelCapabilities | null): ImageAnalysis['capability'] {
  if (!capabilities || capabilities.vision === 'unknown') return 'unknown';
  return capabilities.vision === true ? 'supported' : 'unsupported';
}

export async function analyzeImage(request: ImageRequest): Promise<ImageAnalysis> {
  const capability = detection(request.capabilities);
  const base = {
    capability, recognized: [] as ImageObservation[], uncertain: [] as ImageObservation[],
    answer: '', citations: [] as RagCitation[], processedRemotely: false,
    fallbackReason: null as string | null, unverified: true,
  };

  if (!ALLOWED_MIME.has(request.mime)) {
    return { ...base, fallbackReason: '지원하지 않는 이미지 형식입니다(PNG/JPEG/WebP/GIF만 지원).' };
  }
  if (request.size > MAX_IMAGE_BYTES) {
    return { ...base, fallbackReason: '이미지가 5MB를 초과했습니다.' };
  }
  if (capability !== 'supported') {
    return {
      ...base,
      fallbackReason: capability === 'unknown'
        ? '선택한 모델의 비전 지원 여부를 확인할 수 없습니다. 이미지를 전송하지 않고 텍스트로 문제를 입력해 주세요.'
        : '선택한 모델은 이미지를 처리할 수 없습니다. 텍스트로 문제를 입력해 주세요.',
    };
  }
  if (!request.callVision) {
    return { ...base, fallbackReason: '이 모델의 이미지 분석 경로가 연결되어 있지 않습니다. 텍스트 입력으로 계속해 주세요.' };
  }
  if (request.localOnly && request.endpointScope !== 'localhost') {
    return { ...base, fallbackReason: '로컬 전용 모드에서는 원격 이미지 분석이 차단되었습니다.' };
  }
  if (request.endpointScope !== 'localhost' && !request.consentRemote) {
    return { ...base, fallbackReason: '이미지를 로컬 밖으로 전송하려면 명시적으로 동의해야 합니다.' };
  }

  const result = await request.callVision({
    fileName: request.fileName, mime: request.mime, size: request.size,
    prompt: '사진 속 문제/손글씨/도형을 읽고 인식한 내용과 불확실한 해석을 구분해 한국어로 답하세요.',
  });
  const recognized: ImageObservation[] = [];
  const uncertain: ImageObservation[] = [];
  for (const item of result.recognized.slice(0, 20)) {
    const observation: ImageObservation = {
      text: item.text.slice(0, 1000),
      confidence: item.uncertain ? 'uncertain' : 'recognized',
      ...(item.uncertain ? { note: '모델이 불확실하다고 표시한 해석입니다.' } : {}),
    };
    (item.uncertain ? uncertain : recognized).push(observation);
  }
  return {
    capability, recognized, uncertain,
    answer: result.answer.slice(0, 4000), citations: result.citations.slice(0, 10),
    processedRemotely: request.endpointScope !== 'localhost',
    fallbackReason: null,
    unverified: false,
  };
}
