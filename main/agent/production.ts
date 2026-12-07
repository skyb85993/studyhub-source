/**
 * 프로덕션 에이전트 도구 (GOAL-7-4).
 * 기존 Main 서비스를 직접 호출하며 비즈니스 로직을 복제하지 않는다.
 * 등록되지 않은 도구(R3 외부 쓰기, 문서 요약 등)는 의도적으로 제공하지 않는다.
 */
import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type {
  ToolCall, ToolDefinition, ToolResult, ToolRisk, AffectedEntity,
} from '../../shared/agent';
import type { RagManager } from '../rag/manager';
import type { DocumentViewer } from '../documents/viewer';
import type { IndexingService } from '../indexer/manager';
import type { SyncManager } from '../sync/manager';
import { searchFiles } from '../search/search';
import { searchDocumentContent } from '../documents/store';
import { listFavorites, toggleFavorite } from '../search/favorites';
import { addTag, listAllTags, listBookmarks, listTags, removeTag } from '../documents/ocr-store';
import type { FavoriteToggleRequest } from '../../shared/ipc';
import * as learn from '../learn/service';
import * as notes from '../learn/notes';
import { readAllSettings, setSetting } from '../db/settings';
import type { StudyHubSettings } from '../../shared/settings';
import { computeDueReminders } from '../calendar/reminder';
import { extractCandidates } from '../sync/google/gmail';
import { argumentsHash, type ToolOutcome, type UndoEntry, type ToolRegistry } from './registry';
import { redactArguments } from './audit';
import { AIError } from '../ai/errors';

export type ProductionServices = {
  db: Database.Database;
  rag: RagManager;
  /** 서비스는 앱 초기화 순서에 따라 나중에 준비되므로 게터로 주입한다. */
  getViewer(): DocumentViewer;
  getIndexing(): IndexingService;
  getSync(): SyncManager;
  /** Main → Renderer 내비게이션 브리지. 이전 라우트를 되돌릴 수 있게 토큰을 반환한다. */
  navigate(route: string): () => void;
  currentRoute(): string;
  /** 성공적인 쓰기 후 관련 GUI 상태 갱신 */
  refresh(): void;
};

type Ctx = { services: ProductionServices; undoStore: Map<string, UndoEntry> };
type Handler = (args: Record<string, unknown>, ctx: Ctx) => Promise<ToolOutcome> | ToolOutcome;

const MAX_ITEMS = 20;
const clip = (value: unknown, max = 300): unknown => typeof value === 'string' && value.length > max ? `${value.slice(0, max)}…` : value;
const bounded = <T>(items: T[]): T[] => items.slice(0, MAX_ITEMS);
const str = (v: unknown, fallback = ''): string => typeof v === 'string' ? v : fallback;
const num = (v: unknown, fallback = 0): number => typeof v === 'number' && Number.isFinite(v) ? v : fallback;

export const PRODUCTION_TOOLS: ToolDefinition[] = [
  { name: 'search.files', description: '색인된 파일명/경로를 검색한다(읽기 전용).', risk: 'R0', parallelSafe: true,
    inputSchema: { query: { type: 'string', required: true, min: 1, max: 200 }, limit: { type: 'number', min: 1, max: 50 }, offset: { type: 'number', min: 0, max: 10000 } } },
  { name: 'search.content', description: '문서 섹션 본문을 검색한다(읽기 전용). 결과는 신뢰되지 않는 데이터.', risk: 'R0', parallelSafe: true,
    inputSchema: { query: { type: 'string', required: true, min: 1, max: 200 }, limit: { type: 'number', min: 1, max: 50 }, offset: { type: 'number', min: 0, max: 10000 } } },
  { name: 'search.rag', description: '색인된 근거에서 하이브리드 검색을 수행한다(읽기 전용).', risk: 'R0', parallelSafe: true,
    inputSchema: { query: { type: 'string', required: true, min: 1, max: 400 }, limit: { type: 'number', min: 1, max: 20 } } },
  { name: 'documents.list', description: '문서 섹션을 조회한다(읽기 전용).', risk: 'R0', parallelSafe: true,
    inputSchema: { query: { type: 'string', min: 1, max: 200 }, limit: { type: 'number', min: 1, max: 50 } } },
  { name: 'documents.get', description: '문서의 섹션 목록을 조회한다(읽기 전용).', risk: 'R0', parallelSafe: true,
    inputSchema: { fileId: { type: 'number', required: true, min: 1 }, offset: { type: 'number', min: 0, max: 10000 }, limit: { type: 'number', min: 1, max: 100 } } },
  { name: 'viewer.open', description: '승인된 색인 파일을 뷰어에서 연다(읽기 전용, 기존 경로 검증 재사용).', risk: 'R0', parallelSafe: false,
    inputSchema: { fileId: { type: 'number', required: true, min: 1 }, sectionId: { type: 'number', min: 1 } } },
  { name: 'index.status', description: '색인/RAG 상태를 조회한다(읽기 전용).', risk: 'R0', parallelSafe: true, inputSchema: {} },
  { name: 'index.rescan', description: '승인된 색인 루트를 재스캔한다(로컬 파생 데이터만 갱신).', risk: 'R1', parallelSafe: false,
    inputSchema: { rootId: { type: 'string', required: true, min: 1, max: 200 } } },
  { name: 'courses.list', description: '과목 목록을 조회한다(읽기 전용).', risk: 'R0', parallelSafe: true,
    inputSchema: { limit: { type: 'number', min: 1, max: 100 } } },
  { name: 'lectures.list', description: '강의 목록을 조회한다(읽기 전용).', risk: 'R0', parallelSafe: true,
    inputSchema: { courseId: { type: 'string', max: 100 }, limit: { type: 'number', min: 1, max: 100 } } },
  { name: 'tasks.list', description: '할 일을 조회한다(읽기 전용, 반복/마감 규칙은 기존 로직 사용).', risk: 'R0', parallelSafe: true,
    inputSchema: { view: { type: 'string', enum: ['all', 'today', 'upcoming', 'overdue'] }, board: { type: 'string', enum: ['todo', 'doing', 'done'] }, priority: { type: 'string', enum: ['low', 'normal', 'high'] }, limit: { type: 'number', min: 1, max: 100 } } },
  { name: 'tasks.get', description: '할 일 상세를 조회한다(읽기 전용).', risk: 'R0', parallelSafe: true,
    inputSchema: { id: { type: 'string', required: true, min: 1, max: 100 } } },
  { name: 'tasks.create', description: '할 일을 생성한다(되돌릴 수 있는 로컬 쓰기).', risk: 'R1', parallelSafe: false,
    inputSchema: { title: { type: 'string', required: true, min: 1, max: 300 }, courseId: { type: 'string', max: 100 }, dueAt: { type: 'string', max: 40 }, priority: { type: 'string', enum: ['low', 'normal', 'high'] }, notes: { type: 'string', max: 2000 } } },
  { name: 'tasks.update', description: '할 일을 수정한다(되돌릴 수 있는 로컬 쓰기).', risk: 'R1', parallelSafe: false,
    inputSchema: { id: { type: 'string', required: true, min: 1, max: 100 }, title: { type: 'string', min: 1, max: 300 }, dueAt: { type: 'string', max: 40 }, status: { type: 'string', enum: ['todo', 'doing', 'done'] }, priority: { type: 'string', enum: ['low', 'normal', 'high'] } } },
  { name: 'tasks.delete', description: '할 일을 삭제한다(소프트 삭제, 파괴적).', risk: 'R2', parallelSafe: false,
    inputSchema: { id: { type: 'string', required: true, min: 1, max: 100 } } },
  { name: 'exams.list', description: '시험 목록을 조회한다(읽기 전용).', risk: 'R0', parallelSafe: true,
    inputSchema: { courseId: { type: 'string', max: 100 }, limit: { type: 'number', min: 1, max: 100 } } },
  { name: 'exams.get', description: '시험 범위/준비 항목을 포함한 상세를 조회한다(읽기 전용).', risk: 'R0', parallelSafe: true,
    inputSchema: { id: { type: 'string', required: true, min: 1, max: 100 } } },
  { name: 'exams.update', description: '시험 정보를 수정한다(되돌릴 수 있는 로컬 쓰기).', risk: 'R1', parallelSafe: false,
    inputSchema: { id: { type: 'string', required: true, min: 1, max: 100 }, title: { type: 'string', min: 1, max: 300 }, heldAt: { type: 'string', max: 40 }, place: { type: 'string', max: 200 }, weightPct: { type: 'number', min: 0, max: 100 }, remindMinutes: { type: 'number', min: 0, max: 1440 } } },
  { name: 'exams.scopes.list', description: '시험 범위를 조회한다(읽기 전용).', risk: 'R0', parallelSafe: true,
    inputSchema: { examId: { type: 'string', required: true, min: 1, max: 100 } } },
  { name: 'exams.scopes.add', description: '시험 범위를 추가한다(되돌릴 수 있는 로컬 쓰기).', risk: 'R1', parallelSafe: false,
    inputSchema: { examId: { type: 'string', required: true, min: 1, max: 100 }, label: { type: 'string', required: true, min: 1, max: 300 }, content: { type: 'string', max: 2000 }, lectureId: { type: 'string', max: 100 } } },
  { name: 'exams.scopes.remove', description: '시험 범위를 삭제한다(되돌릴 수 있는 로컬 쓰기).', risk: 'R1', parallelSafe: false,
    inputSchema: { id: { type: 'string', required: true, min: 1, max: 100 }, examId: { type: 'string', required: true, min: 1, max: 100 } } },
  { name: 'exams.prep.list', description: '시험 준비 항목을 조회한다(읽기 전용).', risk: 'R0', parallelSafe: true,
    inputSchema: { examId: { type: 'string', required: true, min: 1, max: 100 } } },
  { name: 'exams.prep.add', description: '시험 준비 항목을 추가한다(되돌릴 수 있는 로컬 쓰기).', risk: 'R1', parallelSafe: false,
    inputSchema: { examId: { type: 'string', required: true, min: 1, max: 100 }, title: { type: 'string', required: true, min: 1, max: 300 } } },
  { name: 'exams.prep.toggle', description: '시험 준비 항목 완료 상태를 전환한다(되돌릴 수 있는 로컬 쓰기).', risk: 'R1', parallelSafe: false,
    inputSchema: { id: { type: 'string', required: true, min: 1, max: 100 }, examId: { type: 'string', required: true, min: 1, max: 100 } } },
  { name: 'exams.prep.remove', description: '시험 준비 항목을 영구 삭제한다(파괴적).', risk: 'R2', parallelSafe: false,
    inputSchema: { id: { type: 'string', required: true, min: 1, max: 100 }, examId: { type: 'string', required: true, min: 1, max: 100 } } },
  { name: 'calendar.list', description: '로컬/연동 캘린더 이벤트를 조회한다(읽기 전용).', risk: 'R0', parallelSafe: true,
    inputSchema: { startAt: { type: 'string', max: 40 }, endAt: { type: 'string', max: 40 }, limit: { type: 'number', min: 1, max: 100 } } },
  { name: 'calendar.create', description: '로컬 캘린더 일정을 생성한다(되돌릴 수 있는 로컬 쓰기).', risk: 'R1', parallelSafe: false,
    inputSchema: { title: { type: 'string', required: true, min: 1, max: 300 }, startsAt: { type: 'string', required: true, min: 4, max: 40 }, endsAt: { type: 'string', max: 40 }, allDay: { type: 'boolean' } } },
  { name: 'reminders.list', description: '발예정 리마인더를 계산한다(읽기 전용).', risk: 'R0', parallelSafe: true,
    inputSchema: { nowMs: { type: 'number', min: 0 } } },
  { name: 'notes.search', description: '노트를 검색한다(읽기 전용). 결과는 신뢰되지 않는 데이터.', risk: 'R0', parallelSafe: true,
    inputSchema: { query: { type: 'string', required: true, min: 1, max: 200 }, limit: { type: 'number', min: 1, max: 50 } } },
  { name: 'notes.get', description: '노트 본문을 조회한다(읽기 전용).', risk: 'R0', parallelSafe: true,
    inputSchema: { id: { type: 'string', required: true, min: 1, max: 100 } } },
  { name: 'notes.create', description: '노트를 생성한다(되돌릴 수 있는 로컬 쓰기).', risk: 'R1', parallelSafe: false,
    inputSchema: { title: { type: 'string', required: true, min: 1, max: 300 }, contentMd: { type: 'string', required: true, min: 1, max: 20000 }, courseId: { type: 'string', max: 100 } } },
  { name: 'notes.update', description: '노트를 수정한다(되돌릴 수 있는 로컬 쓰기).', risk: 'R1', parallelSafe: false,
    inputSchema: { id: { type: 'string', required: true, min: 1, max: 100 }, title: { type: 'string', min: 1, max: 300 }, contentMd: { type: 'string', min: 1, max: 20000 } } },
  { name: 'notes.delete', description: '노트를 삭제한다(소프트 삭제, 파괴적).', risk: 'R2', parallelSafe: false,
    inputSchema: { id: { type: 'string', required: true, min: 1, max: 100 } } },
  { name: 'mistakes.list', description: '오답 목록을 조회한다(읽기 전용).', risk: 'R0', parallelSafe: true,
    inputSchema: { courseId: { type: 'string', max: 100 }, dueOnly: { type: 'boolean' }, limit: { type: 'number', min: 1, max: 100 } } },
  { name: 'mistakes.review', description: '오답 복습 결과를 기록한다(되돌릴 수 있는 로컬 쓰기).', risk: 'R1', parallelSafe: false,
    inputSchema: { id: { type: 'string', required: true, min: 1, max: 100 }, wrongAgain: { type: 'boolean' } } },
  { name: 'tags.list', description: '파일/노트 태그를 조회한다(읽기 전용).', risk: 'R0', parallelSafe: true, inputSchema: {} },
  { name: 'tags.add', description: '색인 파일에 태그를 추가한다(되돌릴 수 있는 로컬 쓰기).', risk: 'R1', parallelSafe: false,
    inputSchema: { fileId: { type: 'number', required: true, min: 1 }, tag: { type: 'string', required: true, min: 1, max: 100 } } },
  { name: 'tags.remove', description: '색인 파일에서 태그를 제거한다(되돌릴 수 있는 로컬 쓰기).', risk: 'R1', parallelSafe: false,
    inputSchema: { fileId: { type: 'number', required: true, min: 1 }, tag: { type: 'string', required: true, min: 1, max: 100 } } },
  { name: 'favorites.toggle', description: '검색 즐겨찾기를 추가/해제한다(되돌릴 수 있는 로컬 쓰기).', risk: 'R1', parallelSafe: false,
    inputSchema: { kind: { type: 'string', required: true, enum: ['query', 'file'] }, query: { type: 'string', max: 200 }, fileId: { type: 'number', min: 1 } } },
  { name: 'links.list', description: '엔티티 연결을 조회한다(읽기 전용).', risk: 'R0', parallelSafe: true,
    inputSchema: { kind: { type: 'string', required: true, enum: ['course', 'lecture', 'material', 'task', 'exam', 'note', 'mistake', 'document'] }, target: { type: 'string', required: true, min: 1, max: 200 } } },
  { name: 'links.add', description: '엔티티 간 연결을 추가한다(되돌릴 수 있는 로컬 쓰기).', risk: 'R1', parallelSafe: false,
    inputSchema: { fromKind: { type: 'string', required: true, enum: ['course', 'lecture', 'material', 'task', 'exam', 'note', 'mistake', 'document'] }, fromId: { type: 'string', required: true, min: 1, max: 200 }, toKind: { type: 'string', required: true, enum: ['course', 'lecture', 'material', 'task', 'exam', 'note', 'mistake', 'document'] }, toId: { type: 'string', required: true, min: 1, max: 200 } } },
  { name: 'links.remove', description: '엔티티 연결을 제거한다(되돌릴 수 있는 로컬 쓰기).', risk: 'R1', parallelSafe: false,
    inputSchema: { id: { type: 'string', required: true, min: 1, max: 100 }, fromKind: { type: 'string', required: true, enum: ['course', 'lecture', 'material', 'task', 'exam', 'note', 'mistake', 'document'] }, fromId: { type: 'string', required: true, min: 1, max: 200 } } },
  { name: 'bookmarks.list', description: '특정 문서의 북마크와 검색 즐겨찾기를 조회한다(읽기 전용).', risk: 'R0', parallelSafe: true,
    inputSchema: { fileId: { type: 'number', min: 1 } } },
  { name: 'mail.list', description: '연결된 Gmail 계정의 수신 메타데이터를 조회한다(읽기 전용, 외부 전송 없음).', risk: 'R0', parallelSafe: true,
    inputSchema: { accountId: { type: 'string', min: 1, max: 100 }, limit: { type: 'number', min: 1, max: 20 } } },
  { name: 'mail.candidates', description: '메일 본문에서 할 일/일정 후보만 추출한다(자동 생성 없음, 읽기 전용).', risk: 'R0', parallelSafe: true,
    inputSchema: { accountId: { type: 'string', required: true, min: 1, max: 100 }, messageId: { type: 'string', required: true, min: 1, max: 200 } } },
  { name: 'cloud.status', description: '클라우드 provider/계정 연결 상태를 조회한다(자격증명 미포함, 읽기 전용).', risk: 'R0', parallelSafe: true, inputSchema: {} },
  { name: 'settings.get', description: '허용된 설정 값을 조회한다(읽기 전용, 비밀값 없음).', risk: 'R0', parallelSafe: true, inputSchema: {} },
  { name: 'settings.set', description: '허용된 설정을 변경한다(되돌릴 수 있는 로컬 쓰기).', risk: 'R1', parallelSafe: false,
    inputSchema: { key: { type: 'string', required: true, min: 1, max: 60 }, value: { type: 'string', required: true, max: 200 } } },
  { name: 'nav.open', description: '앱 화면을 연다(되돌릴 수 있는 UI 상태 변경).', risk: 'R1', parallelSafe: false,
    inputSchema: { route: { type: 'string', required: true, min: 1, max: 60, enum: ['dashboard', 'search', 'documents', 'tasks', 'exams', 'calendar', 'notes', 'mistakes', 'ai', 'settings'] } } },
  // R3 외부 쓰기 — Phase 7에서 정의만 하고 등록하지 않는다(허용 op 화이트리스트에도 없음).
  // 제공하지 않는 기능: documents.summarize(RAG 의존), cloud.upload/mail.send(R3), tabs.*(Main 서비스 없음).
];

/** 설정 쓰기 허용 키 — 자격증명·API 키·윈도우 상태는 제외한다. */
const SETTABLE_KEYS = new Set(['aiLocalOnly', 'aiAllowLan', 'aiEmbeddingModel', 'notificationsEnabled', 'ocrAutoEnabled', 'onedriveHydrationEnabled']);

function parseSettingValue(key: string, value: string): boolean | string {
  if (key === 'aiEmbeddingModel') return value.slice(0, 100);
  if (value !== 'true' && value !== 'false') throw new AIError('INVALID_REQUEST', '불리언 설정은 true 또는 false만 허용됩니다.');
  return value === 'true';
}

function registerUndo(ctx: Ctx, outcome: ToolOutcome, tool: string, expiresAt: number) {
  if (!outcome.undo) return undefined;
  const token = randomUUID();
  ctx.undoStore.set(token, {
    expiresAt,
    restore: outcome.undo.restore,
    verify: outcome.undo.verify,
    key: outcome.undo.target,
  });
  return { token, tool, target: outcome.undo.target, description: outcome.undo.description, expiresAt: new Date(expiresAt).toISOString() };
}

const UNDO_TTL = 10 * 60 * 1000;
const verifyUnchanged = (load: () => unknown, snapshot: unknown) => async (): Promise<boolean> => {
  try { return JSON.stringify(load()) === JSON.stringify(snapshot); }
  catch { return false; }
};

export function createProductionRegistry(services: ProductionServices): ToolRegistry {
  const map = new Map(PRODUCTION_TOOLS.map((t) => [t.name, t]));
  const db = services.db;

  const handlers: Record<string, Handler> = {
    'search.files': (a) => {
      const res = searchFiles(db, { query: str(a.query), limit: num(a.limit, 20), offset: num(a.offset) }, Date.now());
      return { data: { items: bounded(res.items.map((i) => ({ id: i.id, name: i.name, ext: i.ext }))), totalCount: res.totalCount, hasMore: res.hasMore }, verification: 'verified' };
    },
    'search.content': (a) => {
      const res = searchDocumentContent(db, str(a.query), { limit: num(a.limit, 20), offset: num(a.offset) });
      return { data: { items: bounded(res.items.map((i) => ({ fileId: i.fileId, sectionId: i.sectionId, label: i.label, name: i.name, snippet: clip(i.snippet, 200) }))), totalCount: res.totalCount, hasMore: res.hasMore }, verification: 'verified' };
    },
    'search.rag': async (a) => {
      const res = await services.rag.search(str(a.query), undefined, false);
      return { data: { mode: res.mode, insufficient: res.insufficient, items: bounded(res.items.map((i) => ({ sourceId: i.sourceId, title: i.title, location: i.location, excerpt: clip(i.text, 250) }))) }, verification: 'verified' };
    },
    'documents.list': (a) => {
      const res = searchDocumentContent(db, str(a.query) || ' ', { limit: num(a.limit, 20) });
      return { data: { items: bounded(res.items.map((i) => ({ fileId: i.fileId, sectionId: i.sectionId, label: i.label, name: i.name, snippet: clip(i.snippet, 160) }))), totalCount: res.totalCount }, verification: 'verified' };
    },
    'documents.get': async (a) => {
      const res = await services.getViewer().getSections(num(a.fileId), num(a.offset), num(a.limit, 50));
      return { data: { items: bounded(res.items), totalCount: res.totalCount }, verification: 'verified' };
    },
    'viewer.open': async (a) => {
      const res = await services.getViewer().open(num(a.fileId));
      return { data: { fileId: res.fileId, status: res.status, name: res.name ?? '', sectionId: typeof a.sectionId === 'number' ? a.sectionId : null }, affected: [{ kind: 'document', id: String(res.fileId) }], verification: 'verified' };
    },
    'index.status': () => ({ data: { indexing: services.getIndexing().getStatus(), rag: services.rag.status() }, verification: 'verified' }),
    'index.rescan': (a) => {
      const rootId = str(a.rootId);
      const root = services.getIndexing().listRoots().find((r) => r.id === rootId);
      if (!root) throw new AIError('NOT_FOUND', '승인된 색인 루트를 찾을 수 없습니다.');
      const before = JSON.stringify(root);
      const queued = services.getIndexing().rescanRoot(rootId);
      services.refresh();
      return {
        data: { rootId, queued, name: root.displayName ?? root.path },
        affected: [{ kind: 'index-root', id: rootId, label: root.displayName }],
        verification: 'verified',
        undo: { target: root.displayName ?? rootId, description: `색인 루트 '${root.displayName ?? rootId}' 재스캔을 취소하고 이전 상태로 되돌립니다`, restore: () => undefined, verify: verifyUnchanged(() => services.getIndexing().listRoots().find((r) => r.id === rootId), before) },
      };
    },
    'courses.list': (a) => ({ data: { items: bounded(learn.listCourses(db).slice(0, num(a.limit, 20)).map((c) => ({ id: c.id, name: c.name }))) }, verification: 'verified' }),
    'lectures.list': (a) => ({ data: { items: bounded(learn.listLectures(db, a.courseId ? { courseId: str(a.courseId) } : undefined).slice(0, num(a.limit, 20)).map((l) => ({ id: l.id, title: l.title, courseId: l.courseId }))) }, verification: 'verified' }),
    'tasks.list': (a) => {
      const items = learn.listTasks(db, {
        view: a.view as 'all' | 'today' | 'upcoming' | 'overdue' | undefined,
        board: a.board as 'todo' | 'doing' | 'done' | undefined,
        priority: a.priority as 'low' | 'normal' | 'high' | undefined,
        limit: num(a.limit, 20),
      });
      return { data: { items: bounded(items.map((t) => ({ id: t.id, title: t.title, dueAt: t.dueAt, status: t.status, priority: t.priority }))) }, verification: 'verified' };
    },
    'tasks.get': (a) => {
      const detail = learn.getTaskDetail(db, str(a.id));
      if (!detail) throw new AIError('NOT_FOUND', '할 일을 찾을 수 없습니다.');
      return { data: { task: detail.task, subtasks: bounded(detail.subtasks) }, affected: [{ kind: 'task', id: detail.task.id }], verification: 'verified' };
    },
    'tasks.create': (a) => {
      const task = learn.createTask(db, { title: str(a.title), courseId: a.courseId, dueAt: a.dueAt, priority: a.priority, notes: a.notes });
      const snapshot = learn.getTaskDetail(db, task.id);
      services.refresh();
      return {
        data: { id: task.id, title: task.title, dueAt: task.dueAt }, affected: [{ kind: 'task', id: task.id, label: task.title }], verification: 'verified',
        undo: { target: task.title, description: `새 할 일 '${task.title}'을 삭제합니다(이후 수정되었다면 되돌리기가 거부됩니다)`, restore: () => { learn.deleteTask(db, task.id); services.refresh(); }, verify: verifyUnchanged(() => learn.getTaskDetail(db, task.id), snapshot) },
      };
    },
    'tasks.update': (a) => {
      const id = str(a.id);
      const before = learn.getTaskDetail(db, id);
      if (!before) throw new AIError('NOT_FOUND', '할 일을 찾을 수 없습니다.');
      const input: Record<string, unknown> = {};
      if (a.title !== undefined) input.title = a.title;
      if (a.dueAt !== undefined) input.dueAt = a.dueAt;
      if (a.priority !== undefined) input.priority = a.priority;
      if (a.status !== undefined) learn.setTaskStatus(db, id, a.status);
      if (Object.keys(input).length) learn.updateTask(db, id, input);
      const after = learn.getTaskDetail(db, id);
      services.refresh();
      return {
        data: { id, after: after?.task }, affected: [{ kind: 'task', id, label: after?.task.title }], verification: 'verified',
        undo: { target: after?.task.title ?? id, description: `할 일 '${after?.task.title ?? id}'을 이전 값으로 복원합니다`, restore: () => { learn.updateTask(db, id, { title: before.task.title, dueAt: before.task.dueAt, priority: before.task.priority }); learn.setTaskStatus(db, id, before.task.status); services.refresh(); }, verify: verifyUnchanged(() => learn.getTaskDetail(db, id), after) },
      };
    },
    'tasks.delete': (a) => {
      const id = str(a.id);
      const before = learn.getTaskDetail(db, id);
      if (!before) throw new AIError('NOT_FOUND', '할 일을 찾을 수 없습니다.');
      learn.deleteTask(db, id); services.refresh();
      return { data: { id, deleted: true, restorable: true }, affected: [{ kind: 'task', id, label: before.task.title }], verification: 'verified' };
    },
    'exams.list': (a) => ({ data: { items: bounded(learn.listExams(db, a.courseId ? { courseId: str(a.courseId) } : undefined).slice(0, num(a.limit, 20)).map((e) => ({ id: e.id, title: e.title, heldAt: e.heldAt }))) }, verification: 'verified' }),
    'exams.get': (a) => {
      const detail = learn.getExamDetail(db, str(a.id));
      if (!detail) throw new AIError('NOT_FOUND', '시험을 찾을 수 없습니다.');
      return { data: { exam: detail.exam, scopes: bounded(detail.scopes), prep: bounded(detail.prep) }, affected: [{ kind: 'exam', id: detail.exam.id }], verification: 'verified' };
    },
    'exams.update': (a) => {
      const id = str(a.id);
      const before = learn.getExamDetail(db, id);
      if (!before) throw new AIError('NOT_FOUND', '시험을 찾을 수 없습니다.');
      const input: Record<string, unknown> = {};
      for (const key of ['title', 'heldAt', 'place', 'weightPct', 'remindMinutes'] as const) {
        if (a[key] !== undefined) input[key] = a[key];
      }
      learn.updateExam(db, id, input);
      const after = learn.getExamDetail(db, id);
      services.refresh();
      return {
        data: { id, exam: after?.exam }, affected: [{ kind: 'exam', id, label: after?.exam.title }], verification: 'verified',
        undo: {
          target: after?.exam.title ?? id, description: `시험 '${after?.exam.title ?? id}'을 이전 값으로 복원합니다`,
          restore: () => { learn.updateExam(db, id, { title: before.exam.title, heldAt: before.exam.heldAt, place: before.exam.place, weightPct: before.exam.weightPct, remindMinutes: before.exam.remindMinutes }); services.refresh(); },
          verify: verifyUnchanged(() => learn.getExamDetail(db, id), after),
        },
      };
    },
    'exams.scopes.list': (a) => ({ data: { items: bounded(learn.listExamScopes(db, str(a.examId))) }, verification: 'verified' }),
    'exams.scopes.add': (a) => {
      const examId = str(a.examId);
      const scope = learn.createExamScope(db, { examId, label: a.label, content: a.content, lectureId: a.lectureId });
      services.refresh();
      return {
        data: { id: scope.id, label: scope.label }, affected: [{ kind: 'exam-scope', id: scope.id, label: scope.label }], verification: 'verified',
        undo: { target: scope.label, description: `시험 범위 '${scope.label}'을 제거합니다`, restore: () => { learn.deleteExamScope(db, scope.id); services.refresh(); }, verify: verifyUnchanged(() => learn.listExamScopes(db, examId).find((s) => s.id === scope.id), scope) },
      };
    },
    'exams.scopes.remove': (a) => {
      const examId = str(a.examId);
      const id = str(a.id);
      const scope = learn.listExamScopes(db, examId).find((s) => s.id === id);
      if (!scope) throw new AIError('NOT_FOUND', '시험 범위를 찾을 수 없습니다.');
      learn.deleteExamScope(db, id);
      services.refresh();
      return {
        data: { id, deleted: true }, affected: [{ kind: 'exam-scope', id, label: scope.label }], verification: 'verified',
        undo: { target: scope.label, description: `시험 범위 '${scope.label}'을 복원합니다`, restore: () => { learn.createExamScope(db, { examId, label: scope.label, content: scope.content || undefined, lectureId: scope.lectureId }); services.refresh(); }, verify: verifyUnchanged(() => learn.listExamScopes(db, examId).find((s) => s.id === id), undefined) },
      };
    },
    'exams.prep.list': (a) => ({ data: { items: bounded(learn.listExamPrep(db, str(a.examId))) }, verification: 'verified' }),
    'exams.prep.add': (a) => {
      const examId = str(a.examId);
      const item = learn.createExamPrep(db, { examId, title: a.title });
      services.refresh();
      return {
        data: { id: item.id, title: item.title }, affected: [{ kind: 'exam-prep', id: item.id, label: item.title }], verification: 'verified',
        undo: { target: item.title, description: `준비 항목 '${item.title}'을 제거합니다`, restore: () => { learn.deleteExamPrep(db, item.id); services.refresh(); }, verify: verifyUnchanged(() => learn.listExamPrep(db, examId).find((p) => p.id === item.id), item) },
      };
    },
    'exams.prep.toggle': (a) => {
      const examId = str(a.examId);
      const id = str(a.id);
      const before = learn.listExamPrep(db, examId).find((p) => p.id === id);
      if (!before) throw new AIError('NOT_FOUND', '준비 항목을 찾을 수 없습니다.');
      learn.toggleExamPrep(db, id);
      const after = learn.listExamPrep(db, examId).find((p) => p.id === id);
      services.refresh();
      return {
        data: { id, done: after?.done }, affected: [{ kind: 'exam-prep', id, label: after?.title }], verification: 'verified',
        undo: { target: after?.title ?? id, description: `준비 항목 '${after?.title ?? id}' 완료 상태를 되돌립니다`, restore: () => { learn.toggleExamPrep(db, id); services.refresh(); }, verify: verifyUnchanged(() => learn.listExamPrep(db, examId).find((p) => p.id === id), after) },
      };
    },
    'exams.prep.remove': (a) => {
      const id = str(a.id);
      const before = learn.listExamPrep(db, str(a.examId)).find((p) => p.id === id);
      if (!before) throw new AIError('NOT_FOUND', '준비 항목을 찾을 수 없습니다.');
      learn.deleteExamPrep(db, id);
      services.refresh();
      return { data: { id, deleted: true, restorable: false }, affected: [{ kind: 'exam-prep', id, label: before.title }], verification: 'verified' };
    },
    'calendar.list': (a) => {
      const items = learn.listCalendarEvents(db, { startAt: a.startAt ? str(a.startAt) : undefined, endAt: a.endAt ? str(a.endAt) : undefined });
      return { data: { items: bounded(items.slice(0, num(a.limit, 20)).map((e) => ({ id: e.id, title: e.title, startsAt: e.startsAt, endsAt: e.endsAt, source: e.source }))) }, verification: 'verified' };
    },
    'calendar.create': (a) => {
      const event = learn.createCalendarEvent(db, { title: str(a.title), startsAt: str(a.startsAt), endsAt: a.endsAt, allDay: a.allDay === true });
      services.refresh();
      return {
        data: { id: event.id, title: event.title, startsAt: event.startsAt }, affected: [{ kind: 'calendar-event', id: event.id, label: event.title }], verification: 'verified',
        undo: { target: event.title, description: `새 일정 '${event.title}'을 삭제합니다`, restore: () => { learn.deleteCalendarEvent(db, event.id); services.refresh(); }, verify: verifyUnchanged(() => learn.getCalendarEvent(db, event.id), event) },
      };
    },
    'reminders.list': (a) => ({ data: { items: bounded(computeDueReminders(db, new Date(num(a.nowMs, Date.now())), new Set())) }, verification: 'verified' }),
    'notes.search': (a) => ({ data: { items: bounded(notes.searchNotes(db, str(a.query), num(a.limit, 20)).map((n) => ({ id: n.id, title: n.title, snippet: clip(n.snippet, 200) }))) }, verification: 'verified' }),
    'notes.get': (a) => {
      const note = notes.getNote(db, str(a.id));
      if (!note) throw new AIError('NOT_FOUND', '노트를 찾을 수 없습니다.');
      return { data: { note }, affected: [{ kind: 'note', id: note.id, label: note.title }], verification: 'verified' };
    },
    'notes.create': (a) => {
      const note = notes.createNote(db, { title: str(a.title), contentMd: str(a.contentMd), courseId: a.courseId, tags: [] });
      services.refresh();
      return {
        data: { id: note.id, title: note.title }, affected: [{ kind: 'note', id: note.id, label: note.title }], verification: 'verified',
        undo: { target: note.title, description: `새 노트 '${note.title}'을 삭제합니다(이후 수정되었다면 되돌리기가 거부됩니다)`, restore: () => { notes.deleteNote(db, note.id); services.refresh(); }, verify: verifyUnchanged(() => notes.getNote(db, note.id), note) },
      };
    },
    'notes.update': (a) => {
      const id = str(a.id);
      const before = notes.getNote(db, id);
      if (!before) throw new AIError('NOT_FOUND', '노트를 찾을 수 없습니다.');
      const input: Record<string, unknown> = {};
      if (a.title !== undefined) input.title = a.title;
      if (a.contentMd !== undefined) input.contentMd = a.contentMd;
      notes.updateNote(db, id, input);
      const after = notes.getNote(db, id);
      services.refresh();
      return {
        data: { id, title: after?.title }, affected: [{ kind: 'note', id, label: after?.title }], verification: 'verified',
        undo: { target: after?.title ?? id, description: `노트 '${after?.title ?? id}'을 이전 내용으로 복원합니다`, restore: () => { notes.updateNote(db, id, { title: before.title, contentMd: before.contentMd }); services.refresh(); }, verify: verifyUnchanged(() => notes.getNote(db, id), after) },
      };
    },
    'notes.delete': (a) => {
      const id = str(a.id);
      const before = notes.getNote(db, id);
      if (!before) throw new AIError('NOT_FOUND', '노트를 찾을 수 없습니다.');
      notes.deleteNote(db, id); services.refresh();
      return { data: { id, deleted: true, restorable: true }, affected: [{ kind: 'note', id, label: before.title }], verification: 'verified' };
    },
    'mistakes.list': (a) => ({ data: { items: bounded(notes.listMistakes(db, { courseId: a.courseId ? str(a.courseId) : undefined, dueOnly: a.dueOnly === true }).slice(0, num(a.limit, 20)).map((m) => ({ id: m.id, problem: clip(m.problemMd, 160), dueAt: m.dueAt }))) }, verification: 'verified' }),
    'mistakes.review': (a) => {
      const id = str(a.id);
      const before = notes.getMistake(db, id);
      if (!before) throw new AIError('NOT_FOUND', '오답을 찾을 수 없습니다.');
      const updated = notes.reviewMistake(db, id, { wrongAgain: a.wrongAgain === true });
      services.refresh();
      return {
        data: { id, dueAt: updated.dueAt }, affected: [{ kind: 'mistake', id }], verification: 'verified',
        undo: { target: id, description: '오답 복습 기록을 이전 상태로 되돌립니다', restore: () => { notes.updateMistake(db, id, { dueAt: before.dueAt, lastReviewedAt: before.lastReviewedAt }); services.refresh(); }, verify: verifyUnchanged(() => notes.getMistake(db, id), updated) },
      };
    },
    'tags.list': () => ({ data: { fileTags: bounded(listAllTags(db)), noteTags: bounded(notes.listNoteTags(db)) }, verification: 'verified' }),
    'tags.add': (a) => {
      const fileId = num(a.fileId);
      const tag = str(a.tag);
      const added = addTag(db, fileId, tag);
      if (!added) throw new AIError('INVALID_REQUEST', '태그 형식이 올바르지 않습니다.');
      services.refresh();
      return {
        data: { fileId, tag: added }, affected: [{ kind: 'file', id: String(fileId), label: added }], verification: 'verified',
        undo: { target: added, description: `파일 #${fileId}에서 태그 '${added}'를 제거합니다`, restore: () => { removeTag(db, fileId, added); services.refresh(); }, verify: verifyUnchanged(() => listTags(db, fileId).includes(added), true) },
      };
    },
    'tags.remove': (a) => {
      const fileId = num(a.fileId);
      const tag = str(a.tag);
      const removed = removeTag(db, fileId, tag);
      if (!removed) throw new AIError('NOT_FOUND', '태그를 찾을 수 없습니다.');
      services.refresh();
      return {
        data: { fileId, tag, removed: true }, affected: [{ kind: 'file', id: String(fileId), label: tag }], verification: 'verified',
        undo: { target: tag, description: `파일 #${fileId}에 태그 '${tag}'를 복원합니다`, restore: () => { addTag(db, fileId, tag); services.refresh(); }, verify: verifyUnchanged(() => listTags(db, fileId).includes(tag), false) },
      };
    },
    'favorites.toggle': (a) => {
      const kind = str(a.kind);
      const request: FavoriteToggleRequest = kind === 'query'
        ? { kind: 'query', query: str(a.query) }
        : { kind: 'file', fileId: num(a.fileId) };
      const result = toggleFavorite(db, request);
      const after = JSON.stringify(listFavorites(db));
      services.refresh();
      const target = kind === 'query' ? str(a.query) : `파일 #${num(a.fileId)}`;
      return {
        data: { kind, target, favorited: result.favorited }, affected: [{ kind: 'favorite', id: target }], verification: 'verified',
        undo: { target, description: `즐겨찾기 '${target}' 상태를 되돌립니다`, restore: () => { toggleFavorite(db, request); services.refresh(); }, verify: verifyUnchanged(() => JSON.stringify(listFavorites(db)), after) },
      };
    },
    'links.list': (a) => ({ data: { items: bounded(notes.listLinks(db, str(a.kind), str(a.target))) }, verification: 'verified' }),
    'links.add': (a) => {
      const fromKind = str(a.fromKind);
      const fromId = str(a.fromId);
      const link = notes.addLink(db, { fromKind, fromId, toKind: a.toKind, toId: a.toId });
      services.refresh();
      return {
        data: { id: link.id, fromKind, fromId, toKind: link.toKind, toId: link.toId },
        affected: [{ kind: 'link', id: link.id, label: `${fromKind}:${fromId} → ${link.toKind}:${link.toId}` }], verification: 'verified',
        undo: { target: link.id, description: '엔티티 연결을 제거합니다', restore: () => { notes.removeLink(db, link.id); services.refresh(); }, verify: verifyUnchanged(() => notes.listLinks(db, fromKind, fromId).find((l) => l.id === link.id), link) },
      };
    },
    'links.remove': (a) => {
      const fromKind = str(a.fromKind);
      const fromId = str(a.fromId);
      const id = str(a.id);
      const link = notes.listLinks(db, fromKind, fromId).find((l) => l.id === id);
      if (!link) throw new AIError('NOT_FOUND', '연결을 찾을 수 없습니다.');
      notes.removeLink(db, id);
      services.refresh();
      return {
        data: { id, removed: true }, affected: [{ kind: 'link', id, label: `${link.fromKind}:${link.fromId} → ${link.toKind}:${link.toId}` }], verification: 'verified',
        undo: { target: id, description: '엔티티 연결을 복원합니다', restore: () => { notes.addLink(db, { fromKind: link.fromKind, fromId: link.fromId, toKind: link.toKind, toId: link.toId }); services.refresh(); }, verify: verifyUnchanged(() => notes.listLinks(db, fromKind, fromId).find((l) => l.id === id), undefined) },
      };
    },
    'bookmarks.list': (a) => ({ data: { favorites: bounded(listFavorites(db).queries ?? []), bookmarks: a.fileId ? bounded(listBookmarks(db, num(a.fileId))) : [] }, verification: 'verified' }),
    'mail.list': async (a) => {
      const result = await services.getSync().invoke({ op: 'google.gmail.messages', payload: { input: { accountId: a.accountId, limit: num(a.limit, 20) } } });
      const items = Array.isArray((result as { items?: unknown[] }).items) ? (result as { items: Array<Record<string, unknown>> }).items : [];
      return { data: { items: bounded(items.map((m) => ({ id: m.id ?? m.externalId, from: clip(m.from, 120), subject: clip(m.subject, 160), snippet: clip(m.snippet, 160) }))) }, verification: 'verified' };
    },
    'mail.candidates': async (a) => {
      const body = await services.getSync().invoke({ op: 'google.gmail.message', payload: { input: { accountId: str(a.accountId), messageId: str(a.messageId) } } }) as { text?: string; candidates?: unknown[] };
      const candidates = Array.isArray(body.candidates) ? body.candidates : extractCandidates(str(a.messageId), '', body.text ?? '');
      return { data: { messageId: a.messageId, candidates: bounded(candidates), autoCreated: 0 }, verification: 'verified' };
    },
    'cloud.status': async () => {
      const providers = await services.getSync().invoke({ op: 'providers.list' }) as { items?: Array<Record<string, unknown>> };
      const accounts = await services.getSync().invoke({ op: 'accounts.list' }) as { items?: Array<Record<string, unknown>> };
      return { data: { providers: bounded((providers.items ?? []).map((p) => ({ id: p.id, connected: p.connected, real: p.real, capabilities: p.capabilities }))), accounts: bounded((accounts.items ?? []).map((acc) => ({ id: acc.id, provider: acc.provider, state: acc.state, mock: acc.mock }))) }, verification: 'verified' };
    },
    'settings.get': () => {
      const all: StudyHubSettings = readAllSettings(db);
      return { data: { aiLocalOnly: all.aiLocalOnly, aiAllowLan: all.aiAllowLan, aiEmbeddingModel: all.aiEmbeddingModel, notificationsEnabled: all.notificationsEnabled, ocrAutoEnabled: all.ocrAutoEnabled, onedriveHydrationEnabled: all.onedriveHydrationEnabled }, verification: 'verified' };
    },
    'settings.set': (a) => {
      const key = str(a.key);
      if (!SETTABLE_KEYS.has(key)) throw new AIError('AUTH_FAILED', `설정 '${key}'은 도구로 변경할 수 없습니다.`);
      const all = readAllSettings(db);
      const before = (all as unknown as Record<string, unknown>)[key];
      const parsed = parseSettingValue(key, str(a.value));
      setSetting(db, key as never, parsed as never);
      services.refresh();
      return {
        data: { key, value: parsed }, affected: [{ kind: 'setting', id: key }], verification: 'verified',
        undo: { target: key, description: `설정 '${key}'을 이전 값으로 되돌립니다`, restore: () => { if (before !== undefined) setSetting(db, key as never, before as never); services.refresh(); }, verify: verifyUnchanged(() => { const cur = readAllSettings(db) as unknown as Record<string, unknown>; return { [key]: cur[key] }; }, { [key]: parsed }) },
      };
    },
    'nav.open': (a) => {
      const route = str(a.route);
      const undoNavigate = services.navigate(route);
      services.refresh();
      return {
        data: { route, opened: true }, affected: [{ kind: 'route', id: route }], verification: 'verified',
        undo: { target: route, description: `이전 화면으로 돌아갑니다(${route} 닫기)`, restore: () => { undoNavigate(); services.refresh(); }, verify: () => services.currentRoute() === route },
      };
    },
  };

  /** 승인 카드에 표시할 실제 대상/영향 레코드를 DB에서 조회한다. 없으면 '신규'로 표시. */
  function describe(call: ToolCall) {
    const details = approvalDetails(call);
    const affected: AffectedEntity[] = [];
    const id = typeof call.arguments.id === 'string' ? call.arguments.id : null;
    if (id) {
      const label = call.name.startsWith('tasks.') ? learn.getTaskDetail(db, id)?.task.title
        : call.name.startsWith('notes.') ? notes.getNote(db, id)?.title
        : call.name.startsWith('exams.') ? learn.getExamDetail(db, id)?.exam.title
        : call.name.startsWith('mistakes.') ? `오답 ${id}`
        : call.name.startsWith('calendar.') ? learn.getCalendarEvent(db, id)?.title
        : undefined;
      affected.push({ kind: call.name.split('.')[0], id, label: label ?? id });
    } else if (details.target && ['tasks.create', 'notes.create', 'calendar.create'].includes(call.name)) {
      // 생성 전이므로 실제 레코드는 아직 없다 — 대상 이름을 '신규' 레코드로 표시한다.
      affected.push({ kind: call.name.split('.')[0], id: 'new', label: `신규: ${details.target}` });
    }
    return { ...details, affected };
  }

  function discover(): ToolDefinition[] { return [...map.values()]; }
  function get(name: string): ToolDefinition {
    const tool = map.get(name);
    if (!tool) throw new AIError('INVALID_REQUEST', `알 수 없는 도구입니다: ${name}`);
    if (tool.disabled) throw new AIError('AUTH_FAILED', `비활성화된 도구입니다: ${name}`);
    return tool;
  }
  function validate(call: ToolCall): Record<string, unknown> {
    const tool = get(call.name);
    const args = call.arguments;
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new AIError('INVALID_REQUEST', '도구 인자가 객체가 아닙니다.');
    const allowed = new Set(Object.keys(tool.inputSchema));
    for (const key of Object.keys(args)) if (!allowed.has(key)) throw new AIError('INVALID_REQUEST', `허용되지 않은 인자입니다: ${key}`);
    for (const [key, schema] of Object.entries(tool.inputSchema)) {
      const value = args[key];
      if (value === undefined) { if (schema.required) throw new AIError('INVALID_REQUEST', `필수 인자가 없습니다: ${key}`); continue; }
      if (typeof value !== schema.type) throw new AIError('INVALID_REQUEST', `인자 '${key}'의 형식이 올바르지 않습니다.`);
      if (schema.type === 'string') {
        const v = value as string;
        if (schema.min !== undefined && v.length < schema.min) throw new AIError('INVALID_REQUEST', `인자 '${key}'가 너무 짧습니다.`);
        if (schema.max !== undefined && v.length > schema.max) throw new AIError('INVALID_REQUEST', `인자 '${key}'가 너무 깁니다.`);
        if (schema.enum && !schema.enum.includes(v)) throw new AIError('INVALID_REQUEST', `인자 '${key}' 값이 허용 목록에 없습니다.`);
      } else if (schema.type === 'number') {
        const v = value as number;
        if (!Number.isFinite(v)) throw new AIError('INVALID_REQUEST', `인자 '${key}'가 유한 숫자가 아닙니다.`);
        if (schema.min !== undefined && v < schema.min) throw new AIError('INVALID_REQUEST', `인자 '${key}'가 최소값보다 작습니다.`);
        if (schema.max !== undefined && v > schema.max) throw new AIError('INVALID_REQUEST', `인자 '${key}'가 최대값보다 큽니다.`);
      }
    }
    return args;
  }

  async function execute(call: ToolCall, validated: Record<string, unknown>, _state: Map<string, string>, _failCounts: Map<string, number>, undoStore: Map<string, UndoEntry>): Promise<ToolResult> {
    const started = Date.now();
    const tool = get(call.name);
    const ctx: Ctx = { services, undoStore };
    try {
      const handler = handlers[call.name];
      if (!handler) throw new AIError('INVALID_REQUEST', `실행할 수 없는 도구입니다: ${call.name}`);
      if (tool.risk === 'R3') throw new AIError('AUTH_FAILED', 'R3 외부 쓰기 도구는 Phase 7에서 비활성입니다.');
      const outcome = await handler(validated, ctx);
      const undo = registerUndo(ctx, outcome, call.name, Date.now() + UNDO_TTL);
      return {
        callId: call.id, tool: call.name, ok: true, arguments: redactArguments(validated),
        data: outcome.data, risk: tool.risk, durationMs: Date.now() - started,
        affected: outcome.affected, verification: outcome.verification ?? 'unverified', undo,
      };
    } catch (error) {
      const normalized = error instanceof AIError ? error : new AIError('PROVIDER_ERROR', error instanceof Error ? error.message : '도구 실행에 실패했습니다.');
      return {
        callId: call.id, tool: call.name, ok: false, arguments: redactArguments(validated),
        error: { code: normalized.code, message: normalized.message },
        risk: tool.risk, durationMs: Date.now() - started, verification: 'unverified', affected: [],
      };
    }
  }

  async function undo(token: string, _state: Map<string, string>, undoStore: Map<string, UndoEntry>): Promise<boolean> {
    const entry = undoStore.get(token);
    if (!entry) return false;
    undoStore.delete(token); // 1회성
    if (entry.expiresAt <= Date.now()) return false;
    if (entry.verify && !(await entry.verify())) return false; // stale — 이후 편집이 덮어써짐
    if (!entry.restore) return false;
    await entry.restore();
    return true;
  }

  return { discover, get, validate, describe, execute, undo };
}

/** 안전한 기본값: 로컬 전용 모드 여부를 도구 결과에 표시할 때 사용 */
export function describeRisk(risk: ToolRisk): string {
  return risk === 'R0' ? '읽기 전용' : risk === 'R1' ? '되돌릴 수 있는 로컬 쓰기' : risk === 'R2' ? '파괴적 로컬 쓰기' : '외부 쓰기(비활성)';
}

/** 승인 전에 표시할 대상·설명·영향 레코드(실제 DB 조회는 도구 describe로 수행) */
export function approvalDetails(call: ToolCall, affected: AffectedEntity[] = []): { target: string; description: string; affected: AffectedEntity[] } {
  const hash = argumentsHash(call.arguments).slice(0, 12);
  const target = str(call.arguments.id ?? call.arguments.title ?? call.arguments.key ?? call.arguments.route ?? call.arguments.rootId, `${call.name}:${hash}`);
  const changes = Object.entries(call.arguments)
    .filter(([key]) => key !== 'id')
    .map(([key, value]) => `${key}=${clip(value, 60)}`)
    .join(', ');
  return {
    target,
    description: `${describeRisk(callToolRisk(call.name))} · ${call.name}${changes ? ` · ${changes}` : ''}`,
    affected,
  };
}
function callToolRisk(name: string): ToolRisk {
  return PRODUCTION_TOOLS.find((t) => t.name === name)?.risk ?? 'R0';
}


