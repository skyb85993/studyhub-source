/** 하이브리드 RAG 공용 계약 (GOAL-7-2). 검색 결과는 신뢰되지 않는 데이터로 취급한다. */

export type RagSourceKind = 'document' | 'note';

export type RagPassage = {
  id: string;
  sourceKind: RagSourceKind;
  sourceId: string;
  sectionId: number | null;
  ordinal: number | null;
  label: string | null;
  location: string;
  title: string;
  text: string;
  score: number;
  keywordScore: number | null;
  vectorScore: number | null;
};

export type RagCitation = {
  id: string;
  sourceKind: RagSourceKind;
  sourceId: string;
  sectionId: number | null;
  ordinal: number | null;
  title: string;
  location: string;
  excerpt: string;
};

export type RagSearchResult = {
  query: string;
  mode: 'hybrid' | 'keyword';
  items: RagPassage[];
  latencyMs: number;
  insufficient: boolean;
};

export type RagStatus = {
  modelId: string;
  dimensions: number;
  chunks: number;
  documents: number;
  notes: number;
  stale: number;
  lastIndexedAt: string | null;
  fallback: boolean;
};

export type RagProgress = {
  phase: 'starting' | 'embedding' | 'saving' | 'done' | 'error' | 'cancelled';
  processed: number;
  total: number;
};
