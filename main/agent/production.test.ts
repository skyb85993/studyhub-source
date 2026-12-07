/** 프로덕션 에이전트 도구 통합 테스트 (GOAL-7-4) — 격리 DB + 모의 서비스/모델. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { openDatabase } from '../db/database';
import { listFavorites } from '../search/favorites';
import { addTag, listTags } from '../documents/ocr-store';
import { seedRoot } from '../search/search-test-helper';
import * as learn from '../learn/service';
import * as notes from '../learn/notes';
import { createProductionRegistry, PRODUCTION_TOOLS, type ProductionServices } from './production';
import { createPermissionStore } from './permissions';
import { createAuditStore } from './audit';
import { createAgentOrchestrator } from './orchestrator';
import type { ToolCall } from '../../shared/agent';
import type { ChatResult } from '../ai/providers/types';
import type { DocumentViewer } from '../documents/viewer';
import type { IndexingService } from '../indexer/manager';
import type { SyncManager } from '../sync/manager';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) { try { rmSync(d, { recursive: true, force: true }); } catch { /* 잠금 허용 */ } } });
async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'studyhub-prod-agent-'));
  dirs.push(dir);
  return openDatabase({ path: join(dir, 'test.db'), backupDir: join(dir, 'backups') });
}
const call = (id: string, name: string, args: Record<string, unknown>): ToolCall => ({ id, name, arguments: args });
const items = (value: unknown): unknown[] => value as unknown[];
const modelResult = (toolCalls: ToolCall[] = [], content = ''): ChatResult => ({
  content, reasoning: null, toolCalls, latencyMs: 1,
  usage: { promptTokens: 5, completionTokens: 2, totalTokens: 7, cost: null },
});

function services(db: Database.Database, overrides: Partial<ProductionServices> = {}): ProductionServices {
  const routes: string[] = ['dashboard'];
  return {
    db,
    rag: {
      search: vi.fn(async () => ({ query: 'q', mode: 'hybrid' as const, items: [{ sourceId: '1', title: '문서', location: 'p.1', text: '근거 본문' }], latencyMs: 1, insufficient: false })),
      status: vi.fn(() => ({ modelId: 'bge-m3', dimensions: 1024 })),
    } as unknown as ProductionServices['rag'],
    getViewer: () => ({
      open: vi.fn(async (id: number) => ({ fileId: id, status: 'ok', name: 'fixture.md' })),
      getSections: vi.fn(async () => ({ items: [{ id: 2, label: 'p.2', text: '인용 대상' }], totalCount: 1, offset: 0 })),
    }) as unknown as DocumentViewer,
    getIndexing: () => ({
      getStatus: vi.fn(() => ({ running: false })),
      listRoots: vi.fn(() => [{ id: 'root-1', path: 'C:\\공부', displayName: '공부', status: 'ok' }]),
      rescanRoot: vi.fn(() => true),
    }) as unknown as IndexingService,
    getSync: () => ({
      invoke: vi.fn(async ({ op }: { op: string }) => {
        if (op === 'providers.list') return { items: [{ id: 'google-gmail', connected: true, real: false, capabilities: { write: false } }] };
        if (op === 'accounts.list') return { items: [{ id: 'acct-1', provider: 'google-gmail', state: 'connected', mock: true, accessToken: 'SECRET' }] };
        if (op === 'google.gmail.messages') return { items: [{ id: 'msg-1', from: 'prof@example.edu', subject: '과제 제출', snippet: '금요일까지' }] };
        if (op === 'google.gmail.message') return { text: '과제 제출 marquee 5일', candidates: [{ type: 'task', title: '과제 제출' }] };
        return {};
      }),
    }) as unknown as SyncManager,
    navigate: (route) => { routes.push(route); return () => { routes.pop(); }; },
    currentRoute: () => routes[routes.length - 1] ?? 'dashboard',
    refresh: vi.fn(),
    ...overrides,
  };
}

function makeAgent(db: Database.Database, svc: ProductionServices, initialResponses: ChatResult[]) {
  const registry = createProductionRegistry(svc);
  const permissions = createPermissionStore(db);
  const audit = createAuditStore(db);
  const events: import('../../shared/agent').AgentEvent[] = [];
  let responses = initialResponses;
  let index = 0;
  const orchestrator = createAgentOrchestrator({
    registry, permissions, audit,
    callModel: async () => responses[Math.min(index++, responses.length - 1)],
    onEvent: (_sessionId, event) => {
      events.push(event);
      if (event.type === 'approval') orchestrator.decide(event.request.id, true);
    },
    sleep: async () => undefined,
  });
  return { orchestrator, registry, permissions, audit, events, setResponses: (next: ChatResult[]) => { responses = next; index = 0; } };
}

describe('프로덕션 도구 레지스트리', () => {
  it('프로덕션 도구만 등록하고 R3/테스트 도구는 노출하지 않는다', () => {
    const db = {} as Database.Database;
    const registry = createProductionRegistry(services(db));
    const names = registry.discover().map((t) => t.name);
    expect(names.length).toBeGreaterThanOrEqual(30);
    expect(names).not.toContain('test.echo');
    expect(names.some((n) => n.startsWith('test.'))).toBe(false);
    expect(registry.discover().every((t) => t.description.length > 0 && Boolean(t.risk))).toBe(true);
    expect(PRODUCTION_TOOLS.some((t) => t.risk === 'R3')).toBe(false);
    expect(() => registry.get('mail.send')).toThrow();
    expect(() => registry.get('cloud.upload')).toThrow();
    expect(() => registry.validate(call('1', 'unknown', {}))).toThrow();
    expect(() => registry.validate(call('2', 'tasks.create', { title: 1 }))).toThrow();
    expect(() => registry.validate(call('3', 'tasks.create', { title: 'ok', evil: true }))).toThrow();
  });
});

describe('R0 읽기 도구 — 기존 서비스와 동일 결과', () => {
  it('검색/문서/인덱스/설정/근거를 조회한다', async () => {
    const db = await fixture();
    const rootId = seedRoot(db, 'C:\\공부', [{ name: '알고리즘노트.md' }]);
    const registry = createProductionRegistry(services(db));
    const undoStore = new Map();
    const run = async (name: string, args: Record<string, unknown>) => {
      const validated = registry.validate(call(name, name, args));
      return registry.execute(call(name, name, validated), validated, new Map(), new Map(), undoStore);
    };
    const files = await run('search.files', { query: '알고리즘' });
    expect(files.ok).toBe(true);
    expect(items(files.data?.items).length).toBeGreaterThan(0);
    const content = await run('search.content', { query: '알고리즘' });
    expect(content.ok).toBe(true);
    const rag = await run('search.rag', { query: '시험 범위' });
    expect(rag.data?.mode).toBe('hybrid');
    const docs = await run('documents.get', { fileId: Number(db.prepare('SELECT id FROM indexed_files LIMIT 1').get() ? 1 : 1) });
    expect(docs.ok).toBe(true);
    const opened = await run('viewer.open', { fileId: 1, sectionId: 2 });
    expect(opened.data?.status).toBe('ok');
    const status = await run('index.status', {});
    expect(status.ok).toBe(true);
    expect(status.verification).toBe('verified');
    const settings = await run('settings.get', {});
    expect(settings.data?.aiLocalOnly).toBe(true);
    expect(JSON.stringify(settings.data)).not.toMatch(/token|apiKey|clientId/i);
    const tags = await run('tags.list', {});
    expect(tags.ok).toBe(true);
    const bookmarks = await run('bookmarks.list', { fileId: 1 });
    expect(bookmarks.ok).toBe(true);
    const reminders = await run('reminders.list', {});
    expect(reminders.ok).toBe(true);
    expect(rootId).toBeTruthy();
  });

  it('과목/강의/할 일/시험/캘린더/오답/노트를 읽는다', async () => {
    const db = await fixture();
    const term = learn.createTerm(db, { name: '2026-1' });
    const course = learn.createCourse(db, { name: '알고리즘', termId: term.id });
    learn.createLecture(db, { courseId: course.id, title: '1주차' });
    const task = learn.createTask(db, { title: '과제 1', courseId: course.id });
    const exam = learn.createExam(db, { courseId: course.id, title: '중간고사', heldAt: '2026-12-01T09:00' });
    learn.createCalendarEvent(db, { title: 'StudyHub 모임', startsAt: '2026-12-01T09:00' });
    const note = notes.createNote(db, { title: '요약 노트', contentMd: '중요 내용', courseId: course.id, tags: [] });
    notes.createMistake(db, { problemMd: '문제', userAnswerMd: '오답', correctAnswerMd: '정답', courseId: course.id });

    const registry = createProductionRegistry(services(db));
    const read = async (name: string, args: Record<string, unknown> = {}) => {
      const validated = registry.validate(call(name, name, args));
      return registry.execute(call(name, name, validated), validated, new Map(), new Map(), new Map());
    };
    expect(items((await read('courses.list')).data?.items)).toHaveLength(1);
    expect(items((await read('lectures.list', { courseId: course.id })).data?.items)).toHaveLength(1);
    expect(items((await read('tasks.list')).data?.items)).toHaveLength(1);
    expect(((await read('tasks.get', { id: task.id })).data?.task as { title: string }).title).toBe('과제 1');
    expect(items((await read('exams.list')).data?.items)).toHaveLength(1);
    expect(((await read('exams.get', { id: exam.id })).data?.exam as { title: string }).title).toBe('중간고사');
    expect(items((await read('calendar.list')).data?.items)).toHaveLength(1);
    expect(items((await read('notes.search', { query: '요약' })).data?.items)).toHaveLength(1);
    expect(((await read('notes.get', { id: note.id })).data?.note as { title: string }).title).toBe('요약 노트');
    expect(items((await read('mistakes.list')).data?.items)).toHaveLength(1);
  });

  it('문서 목록과 색인 재스캔도 기존 서비스를 사용한다', async () => {
    const db = await fixture();
    seedRoot(db, 'C:\\공부', [{ name: '재스캔대상.md' }]);
    const file = db.prepare('SELECT id, size, mtime_ms FROM indexed_files LIMIT 1').get() as { id: number; size: number; mtime_ms: number };
    db.prepare("INSERT INTO document_extractions (file_id, state, source_ext, size, mtime_ms) VALUES (?, 'done', '.md', ?, ?)").run(file.id, file.size, file.mtime_ms);
    db.prepare("INSERT INTO document_sections (file_id, ordinal, kind, label, text, search_key, source, char_start, char_end) VALUES (?, 1, 'section', '본문', '재스캔대상 본문', '재스캔대상 본문', 'native', 0, 20)").run(file.id);
    const svc = services(db);
    const registry = createProductionRegistry(svc);
    const read = async (name: string, args: Record<string, unknown>) => {
      const validated = registry.validate(call(name, name, args));
      return registry.execute(call(name, name, validated), validated, new Map(), new Map(), new Map());
    };
    const list = await read('documents.list', { query: '본문' });
    expect(list.ok).toBe(true);
    expect(items(list.data?.items).length).toBeGreaterThan(0);
    const rescan = await read('index.rescan', { rootId: 'root-1' });
    expect(rescan.ok).toBe(true);
    expect(rescan.data?.queued).toBe(true);
    expect(rescan.undo?.target).toBe('공부');
  });

  it('Gmail 후보는 추출만 하고 자동 생성하지 않으며 계정 상태/자격증명을 노출하지 않는다', async () => {
    const db = await fixture();
    const registry = createProductionRegistry(services(db));
    const read = async (name: string, args: Record<string, unknown>) => {
      const validated = registry.validate(call(name, name, args));
      return registry.execute(call(name, name, validated), validated, new Map(), new Map(), new Map());
    };
    const list = await read('mail.list', { accountId: 'acct-1' });
    expect(list.ok).toBe(true);
    expect(JSON.stringify(list.data)).not.toMatch(/SECRET|token/i);
    const candidates = await read('mail.candidates', { accountId: 'acct-1', messageId: 'msg-1' });
    expect(candidates.data?.autoCreated).toBe(0);
    expect((candidates.data?.candidates as unknown[]).length).toBeGreaterThan(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM tasks').get()).toMatchObject({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM calendar_events').get()).toMatchObject({ n: 0 });
    const cloud = await read('cloud.status', {});
    expect(cloud.ok).toBe(true);
    expect(JSON.stringify(cloud.data)).not.toMatch(/SECRET|accessToken/i);
  });
});

describe('R1/R2 쓰기 — 승인·되돌리기·stale 검증', () => {
  it('할 일/노트/일정/설정/내비게이션을 실행하고 되돌린다', async () => {
    const db = await fixture();
    const svc = services(db);
    const { orchestrator } = makeAgent(db, svc, [
      modelResult([call('1', 'tasks.create', { title: '승인된 할 일' })]),
      modelResult([call('2', 'notes.create', { title: '승인된 노트', contentMd: '본문' })]),
      modelResult([call('3', 'calendar.create', { title: '승인된 일정', startsAt: '2026-12-02T10:00' })]),
      modelResult([call('4', 'settings.set', { key: 'notificationsEnabled', value: 'false' })]),
      modelResult([call('5', 'nav.open', { route: 'tasks' })]),
      modelResult([], '완료'),
    ]);
    const result = await orchestrator.run('s1', '등록해줘');
    expect(result.stopped).toBe('done');
    expect(result.toolCalls.every((t) => t.ok)).toBe(true);
    expect(result.undoContracts).toHaveLength(5);
    expect(result.toolCalls.find((t) => t.tool === 'tasks.create')?.affected?.[0]).toMatchObject({ kind: 'task', label: '승인된 할 일' });
    expect(db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE title = ?').get('승인된 할 일')).toMatchObject({ n: 1 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM notes WHERE title = ?').get('승인된 노트')).toMatchObject({ n: 1 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM calendar_events WHERE title = ?').get('승인된 일정')).toMatchObject({ n: 1 });

    for (const undo of [...result.undoContracts].reverse()) {
      expect(await orchestrator.undo('s1', undo.token)).toBe(true);
    }
    expect(db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE title = ? AND deleted_at IS NULL').get('승인된 할 일')).toMatchObject({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM notes WHERE title = ? AND deleted_at IS NULL').get('승인된 노트')).toMatchObject({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM calendar_events WHERE title = ? AND deleted_at IS NULL').get('승인된 일정')).toMatchObject({ n: 0 });
    expect(svc.currentRoute()).toBe('dashboard');
  });

  it('승인 거부는 아무 부작용도 만들지 않는다', async () => {
    const db = await fixture();
    const { orchestrator } = (() => {
      const registry = createProductionRegistry(services(db));
      const permissions = createPermissionStore(db);
      const audit = createAuditStore(db);
      const agent = createAgentOrchestrator({
        registry, permissions, audit,
        callModel: async () => modelResult([call('1', 'tasks.create', { title: '거부될 할 일' })]),
        onEvent: (_s, event) => { if (event.type === 'approval') agent.decide(event.request.id, false); },
        sleep: async () => undefined,
      });
      return { orchestrator: agent };
    })();
    const result = await orchestrator.run('s1', '만들어줘');
    expect(result.stopped).toBe('denied');
    expect(db.prepare('SELECT COUNT(*) AS n FROM tasks').get()).toMatchObject({ n: 0 });
  });

  it('이후 편집이 있으면 stale 되돌리기를 거부하고 토큰 재생도 막는다', async () => {
    const db = await fixture();
    const svc = services(db);
    const { orchestrator } = makeAgent(db, svc, [
      modelResult([call('1', 'notes.create', { title: '원본', contentMd: '원본 내용' })]),
      modelResult([], '완료'),
    ]);
    const created = await orchestrator.run('s1', '노트 생성');
    const token = created.undoContracts[0].token;
    const noteId = String(created.toolCalls[0].affected?.[0].id);
    notes.updateNote(db, noteId, { contentMd: '사용자가 직접 수정한 내용' });
    expect(await orchestrator.undo('s1', token)).toBe(false); // stale
    expect(notes.getNote(db, noteId)?.contentMd).toBe('사용자가 직접 수정한 내용');

    const db2 = await fixture();
    const agent2 = makeAgent(db2, services(db2), [
      modelResult([call('1', 'tasks.create', { title: '되돌릴 할 일' })]), modelResult([], ''),
    ]);
    const r2 = await agent2.orchestrator.run('s2', '생성');
    const t2 = r2.undoContracts[0].token;
    expect(await agent2.orchestrator.undo('s2', t2)).toBe(true);
    expect(await agent2.orchestrator.undo('s2', t2)).toBe(false); // 재생 방지
  });

  it('수정/삭제 오답 복습도 실제 서비스로 실행된다', async () => {
    const db = await fixture();
    const term = learn.createTerm(db, { name: '2026-1' });
    const course = learn.createCourse(db, { name: '과목', termId: term.id });
    const task = learn.createTask(db, { title: '수정 대상', courseId: course.id });
    const note = notes.createNote(db, { title: '수정 노트', contentMd: '이전', courseId: course.id, tags: [] });
    const mistake = notes.createMistake(db, { problemMd: '문제', userAnswerMd: '오답', correctAnswerMd: '정답', courseId: course.id });
    const { orchestrator } = makeAgent(db, services(db), [
      modelResult([call('1', 'tasks.update', { id: task.id, title: '수정됨' })]),
      modelResult([call('2', 'notes.update', { id: note.id, contentMd: '이후' })]),
      modelResult([call('3', 'mistakes.review', { id: mistake.id, wrongAgain: false })]),
      modelResult([call('4', 'tasks.delete', { id: task.id })]),
      modelResult([call('5', 'notes.delete', { id: note.id })]),
      modelResult([], '완료'),
    ]);
    const result = await orchestrator.run('s1', '수정해줘');
    expect(result.stopped).toBe('done');
    expect(result.toolCalls.every((t) => t.ok)).toBe(true);
    expect(learn.getTaskDetail(db, task.id)).toBeNull(); // tasks.delete
    expect(notes.getNote(db, note.id)).toBeNull(); // notes.delete
    expect(((result.toolCalls[0].data?.after as { title: string }).title)).toBe('수정됨');
    expect(result.toolCalls[1].data?.title).toBe('수정 노트');
  });

  it('계정 미인증 접근은 거부되고 클라우드 도구는 읽기 op만 호출한다', async () => {
    const db = await fixture();
    const ops: string[] = [];
    const svc = services(db, {
      getSync: () => ({
        invoke: vi.fn(async ({ op, payload }: { op: string; payload?: { input?: Record<string, unknown> } }) => {
          ops.push(op);
          const accountId = payload?.input?.accountId;
          if (op.startsWith('google.gmail.') && accountId !== 'acct-1') throw new Error('Gmail 계정을 찾을 수 없습니다.');
          if (op === 'providers.list') return { items: [] };
          if (op === 'accounts.list') return { items: [] };
          return { items: [] };
        }),
      }) as unknown as SyncManager,
    });
    const registry = createProductionRegistry(svc);
    const run = async (name: string, args: Record<string, unknown>) => {
      const validated = registry.validate(call(name, name, args));
      return registry.execute(call(name, name, validated), validated, new Map(), new Map(), new Map());
    };
    expect((await run('mail.list', { accountId: 'other-account' })).ok).toBe(false);
    expect((await run('mail.candidates', { accountId: 'other-account', messageId: 'm1' })).ok).toBe(false);
    await run('mail.list', { accountId: 'acct-1' });
    await run('cloud.status', {});
    expect(ops.every((op) => op === 'providers.list' || op === 'accounts.list' || op.startsWith('google.gmail.'))).toBe(true);
    expect(ops.some((op) => /send|upload|add|write|delete/i.test(op))).toBe(false);
  });

  it('엔티티 연결·태그·즐겨찾기·시험 준비 항목을 실제 서비스로 쓰고 되돌린다', async () => {
    const db = await fixture();
    seedRoot(db, 'C:\\공부', [{ name: '태그대상.md' }]);
    const fileId = Number((db.prepare('SELECT id FROM indexed_files LIMIT 1').get() as { id: number }).id);
    const term = learn.createTerm(db, { name: '2026-2' });
    const course = learn.createCourse(db, { name: '자료구조', termId: term.id });
    const lecture = learn.createLecture(db, { courseId: course.id, title: '1주' });
    const task = learn.createTask(db, { title: '연결할 할 일', courseId: course.id });
    const note = notes.createNote(db, { title: '연결할 노트', contentMd: '본문', courseId: course.id, tags: [] });
    const exam = learn.createExam(db, { courseId: course.id, title: '기말고사', heldAt: '2026-12-20T09:00' });

    const { orchestrator, setResponses } = makeAgent(db, services(db), [
      modelResult([
        call('1', 'links.add', { fromKind: 'task', fromId: task.id, toKind: 'note', toId: note.id }),
        call('2', 'tags.add', { fileId, tag: '시험대비' }),
        call('3', 'favorites.toggle', { kind: 'query', query: '자료구조' }),
      ]),
      modelResult([], '완료'),
    ]);
    // 생성된 ID가 필요하므로 두 번의 run으로 나눈다.
    const first = await orchestrator.run('s1', '연결과 태그 추가');
    expect(first.stopped).toBe('done');
    expect(first.toolCalls.slice(0, 3).every((t) => t.ok)).toBe(true);
    const linkId = String(first.toolCalls[0].data?.id);
    expect(notes.listLinks(db, 'task', task.id).some((l) => l.id === linkId)).toBe(true);
    expect(db.prepare('SELECT tag FROM file_tags WHERE file_id = ?').all(fileId)).toEqual([{ tag: '시험대비' }]);
    expect(JSON.stringify(listFavorites(db))).toContain('자료구조');

    setResponses([
      modelResult([
        call('4', 'exams.update', { id: exam.id, title: '기말고사(수정)' }),
        call('5', 'exams.scopes.add', { examId: exam.id, label: '1~4주', lectureId: lecture.id }),
        call('6', 'exams.prep.add', { examId: exam.id, title: '노트 정리' }),
      ]),
      modelResult([], '완료'),
    ]);
    const second = await orchestrator.run('s1', '시험 수정');
    expect(second.stopped).toBe('done');
    expect(second.toolCalls.every((t) => t.ok)).toBe(true);
    expect(learn.getExamDetail(db, exam.id)?.exam.title).toBe('기말고사(수정)');
    expect(learn.listExamScopes(db, exam.id)).toHaveLength(1);
    const prep = learn.listExamPrep(db, exam.id);
    expect(prep).toHaveLength(1);

    // 조회 도구로 실제 서비스 결과 확인
    const registry = createProductionRegistry(services(db));
    const read = async (name: string, args: Record<string, unknown>) => {
      const validated = registry.validate(call(name, name, args));
      return registry.execute(call(name, name, validated), validated, new Map(), new Map(), new Map());
    };
    expect(items((await read('links.list', { kind: 'task', target: task.id })).data?.items)).toHaveLength(1);
    expect(items((await read('exams.scopes.list', { examId: exam.id })).data?.items)).toHaveLength(1);
    expect(items((await read('exams.prep.list', { examId: exam.id })).data?.items)).toHaveLength(1);

    // undo: 생성/수정/추가 되돌리기
    const undos = [...first.undoContracts, ...second.undoContracts].reverse();
    for (const undo of undos) expect(await orchestrator.undo('s1', undo.token)).toBe(true);
    expect(notes.listLinks(db, 'task', task.id)).toHaveLength(0);
    expect(db.prepare('SELECT tag FROM file_tags WHERE file_id = ?').all(fileId)).toEqual([]);
    expect(JSON.stringify(listFavorites(db))).not.toContain('자료구조');
    expect(learn.getExamDetail(db, exam.id)?.exam.title).toBe('기말고사');
    expect(learn.listExamScopes(db, exam.id)).toHaveLength(0);
    expect(learn.listExamPrep(db, exam.id)).toHaveLength(0);
  });

  it('links.remove / tags.remove / exams.scopes.remove / exams.prep.toggle / exams.prep.remove 를 실제로 실행한다', async () => {
    const db = await fixture();
    seedRoot(db, 'C:\\공부', [{ name: '제거대상.md' }]);
    const fileId = Number((db.prepare('SELECT id FROM indexed_files LIMIT 1').get() as { id: number }).id);
    addTag(db, fileId, '제거태그');
    const term = learn.createTerm(db, { name: '2026-3' });
    const course = learn.createCourse(db, { name: '운영체제', termId: term.id });
    const task = learn.createTask(db, { title: '연결 원본', courseId: course.id });
    const note = notes.createNote(db, { title: '연결 대상', contentMd: '본문', courseId: course.id, tags: [] });
    const link = notes.addLink(db, { fromKind: 'task', fromId: task.id, toKind: 'note', toId: note.id });
    const exam = learn.createExam(db, { courseId: course.id, title: '중간고사', heldAt: '2026-12-01T09:00' });
    const scope = learn.createExamScope(db, { examId: exam.id, label: '1~2주' });
    const prepToggle = learn.createExamPrep(db, { examId: exam.id, title: '전환 대상' });
    const prepDelete = learn.createExamPrep(db, { examId: exam.id, title: '삭제 대상' });

    const svc = services(db);
    const registry = createProductionRegistry(svc);
    const undoStore = new Map();
    const execute = async (name: string, args: Record<string, unknown>) => {
      const validated = registry.validate(call(name, name, args));
      return registry.execute(call(name, name, validated), validated, new Map(), new Map(), undoStore);
    };

    const removedLink = await execute('links.remove', { id: link.id, fromKind: 'task', fromId: task.id });
    expect(removedLink.ok).toBe(true);
    expect(removedLink.verification).toBe('verified');
    expect(removedLink.affected?.[0]).toMatchObject({ kind: 'link', id: link.id });
    expect(notes.listLinks(db, 'task', task.id)).toHaveLength(0);

    const removedTag = await execute('tags.remove', { fileId, tag: '제거태그' });
    expect(removedTag.ok).toBe(true);
    expect(removedTag.affected?.[0]).toMatchObject({ kind: 'file', id: String(fileId), label: '제거태그' });
    expect(listTags(db, fileId)).toEqual([]);

    const removedScope = await execute('exams.scopes.remove', { id: scope.id, examId: exam.id });
    expect(removedScope.ok).toBe(true);
    expect(removedScope.affected?.[0]).toMatchObject({ kind: 'exam-scope', id: scope.id, label: '1~2주' });
    expect(learn.listExamScopes(db, exam.id)).toHaveLength(0);

    const toggled = await execute('exams.prep.toggle', { id: prepToggle.id, examId: exam.id });
    expect(toggled.ok).toBe(true);
    expect(toggled.data?.done).toBe(true);
    expect(learn.listExamPrep(db, exam.id).find((p) => p.id === prepToggle.id)?.done).toBe(true);

    const removedPrep = await execute('exams.prep.remove', { id: prepDelete.id, examId: exam.id });
    expect(removedPrep.ok).toBe(true);
    expect(removedPrep.risk).toBe('R2');
    expect(removedPrep.data).toMatchObject({ deleted: true, restorable: false });
    expect(removedPrep.undo).toBeUndefined();
    expect(learn.listExamPrep(db, exam.id).some((p) => p.id === prepDelete.id)).toBe(false);

    // 되돌리기: 링크/태그/범위/완료상태 복원
    for (const result of [removedLink, removedTag, removedScope, toggled]) {
      expect(result.undo).toBeDefined();
      expect(await registry.undo(result.undo!.token, new Map(), undoStore)).toBe(true);
    }
    expect(notes.listLinks(db, 'task', task.id)).toHaveLength(1);
    expect(listTags(db, fileId)).toEqual(['제거태그']);
    expect(learn.listExamScopes(db, exam.id)).toHaveLength(1);
    expect(learn.listExamPrep(db, exam.id).find((p) => p.id === prepToggle.id)?.done).toBe(false);
    expect(svc.refresh).toHaveBeenCalled();
  });

  it('새 쓰기 도구는 승인 없이는 실행되지 않고 스키마를 엄격히 검증한다', async () => {
    const db = await fixture();
    const registry = createProductionRegistry(services(db));
    for (const [name, args] of [
      ['links.add', { fromKind: 'task', fromId: 'x', toKind: 'bogus', toId: 'y' }],
      ['tags.add', { fileId: 1, tag: '' }],
      ['exams.prep.add', { examId: 'x' }],
      ['favorites.toggle', { kind: 'bogus' }],
    ] as Array<[string, Record<string, unknown>]>) {
      expect(() => registry.validate(call('1', name, args))).toThrow();
    }
    const result = createProductionRegistry(services(db)).discover();
    for (const name of ['links.add', 'links.remove', 'tags.add', 'favorites.toggle', 'exams.update', 'exams.scopes.add', 'exams.prep.add']) {
      const tool = result.find((t) => t.name === name);
      expect(tool?.risk).toBe('R1');
    }
    expect(result.find((t) => t.name === 'exams.prep.remove')?.risk).toBe('R2');
  });

  it('R3 외부 쓰기는 레지스트리에 없고 실행될 수 없다', async () => {
    const db = await fixture();
    const registry = createProductionRegistry(services(db));
    expect(() => registry.get('mail.send')).toThrow();
    expect(() => registry.get('cloud.upload')).toThrow();
    const { orchestrator } = makeAgent(db, services(db), [
      modelResult([call('1', 'mail.send', { message: '전송' })]), modelResult([], ''),
    ]);
    const result = await orchestrator.run('s1', '메일 보내줘');
    expect(result.toolCalls[0].ok).toBe(false);
    expect(result.toolCalls[0].error?.code).toBe('INVALID_REQUEST');
    expect(result.undoContracts).toHaveLength(0);
  });

  it('결과는 bounded이며 승인 전 영향 레코드를 조회한다', async () => {
    const db = await fixture();
    const svc = services(db);
    const registry = createProductionRegistry(svc);
    const described = registry.describe?.(call('1', 'notes.update', { id: 'note-1', contentMd: '변경' }));
    expect(described?.affected?.[0]).toMatchObject({ kind: 'notes', id: 'note-1' });
    expect(described?.description).toContain('contentMd=');
    for (let i = 0; i < 35; i += 1) learn.createTask(db, { title: `할 일 ${i}` });
    const validated = registry.validate(call('2', 'tasks.list', { limit: 20 }));
    const result = await registry.execute(call('2', 'tasks.list', validated), validated, new Map(), new Map(), new Map());
    expect(items(result.data?.items).length).toBeLessThanOrEqual(20);
    expect(svc.refresh).not.toHaveBeenCalled();
  });
});
