/**
 * 오답 분석 (GOAL-7-5) — 순수 함수. 기존 1/3/7/30일 복습 주기는 변경하지 않는다.
 * 오답 레코드에서 반복 취약 개념을 찾고 관련 강의/노트를 추천한다(추천は 제안일 뿐 자동 수정 없음).
 */
import type { MistakeAnalysis, MistakeCategory, WeakConcept } from '../../shared/learning';

export type MistakeInput = {
  id: string;
  courseId: string | null;
  problemMd: string;
  causeTag: string | null;
  wrongAgainCount: number;
  completed: boolean;
  dueAt: string | null;
};

export type RecommendationSource = { id: string; courseId: string | null; title: string; content: string };

const CATEGORY_BY_TAG: Record<string, MistakeCategory> = {
  concept: 'conceptual',
  careless: 'careless',
  time: 'time-management',
  memory: 'memorization',
};

export function categorizeMistake(mistake: MistakeInput): MistakeCategory {
  return CATEGORY_BY_TAG[mistake.causeTag ?? ''] ?? 'unknown';
}

/** 한국어 노트/문제 본문에서 개념 키워드를 추출한다(외부 호출 없음). */
function keywords(text: string): string[] {
  const cleaned = text.replace(/[#*`>\-[\]()]/g, ' ').normalize('NFC');
  const tokens = cleaned.match(/[가-힣A-Za-z0-9]{2,12}/g) ?? [];
  const stop = new Set(['문제', '정답', '풀이', '내답', '답안', '다음', '이것', '그것', '그리고', '때문', '위해', '대해', 'the', 'and', 'for', 'with']);
  return [...new Set(tokens.filter((t) => !stop.has(t)))].slice(0, 12);
}

export function analyzeMistakes(
  mistakes: MistakeInput[],
  lectures: RecommendationSource[],
  notes: RecommendationSource[],
  options: { minCount?: number } = {},
): MistakeAnalysis {
  const active = mistakes.filter((m) => !m.completed);
  const minCount = Math.max(1, options.minCount ?? 2);
  const categories: Record<MistakeCategory, number> = {
    conceptual: 0, careless: 0, 'time-management': 0, memorization: 0, unknown: 0,
  };
  for (const mistake of active) categories[categorizeMistake(mistake)] += 1;

  const byKeyword = new Map<string, string[]>();
  for (const mistake of active) {
    for (const keyword of keywords(mistake.problemMd)) {
      byKeyword.set(keyword, [...(byKeyword.get(keyword) ?? []), mistake.id]);
    }
  }

  const weakConcepts: WeakConcept[] = [];
  for (const [label, mistakeIds] of byKeyword) {
    if (mistakeIds.length < minCount) continue;
    const related = active.filter((m) => mistakeIds.includes(m.id));
    const category = related.map(categorizeMistake).sort((a, b) =>
      categories[b] - categories[a])[0] ?? 'unknown';
    const courseIds = new Set(related.map((m) => m.courseId).filter(Boolean));
    const contains = (source: RecommendationSource) => source.content.includes(label)
      || source.title.includes(label);
    weakConcepts.push({
      label,
      count: mistakeIds.length,
      category,
      mistakeIds,
      recommendedLectureIds: lectures.filter((l) => contains(l) && (l.courseId === null || courseIds.has(l.courseId))).map((l) => l.id).slice(0, 5),
      recommendedNoteIds: notes.filter((n) => contains(n) && (n.courseId === null || courseIds.has(n.courseId))).map((n) => n.id).slice(0, 5),
    });
  }
  weakConcepts.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  const top = weakConcepts.slice(0, 5);
  const categoryLabels: Record<MistakeCategory, string> = {
    conceptual: '개념 오류', careless: '부주의', 'time-management': '시간 관리',
    memorization: '암기 부족', unknown: '미분류',
  };
  const topCategory = Object.entries(categories).sort((a, b) => b[1] - a[1])[0]?.[0] as MistakeCategory | undefined;
  const summary = active.length === 0
    ? '미해결 오답이 없습니다.'
    : `미해결 오답 ${active.length}건을 분석했습니다. 반복 개념 ${weakConcepts.length}개를 찾았고, `
      + `가장 많은 유형은 ${topCategory ? categoryLabels[topCategory] : '미분류'}입니다.`
      + (top.length ? ` 주요 취약 개념: ${top.map((w) => `${w.label}(${w.count}회)`).join(', ')}.` : '');

  return { total: active.length, categories, weakConcepts: top, summary, unverified: false };
}
