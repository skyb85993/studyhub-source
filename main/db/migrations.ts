/**
 * 버전드 마이그레이션 (사용자_version pragma 기준).
 * 각 마이그레이션은 독립 트랜잭션으로 실행되며, 실패하면 해당 마이그레이션만 롤백된다.
 * 적용 전 기존 파일 DB는 pre-migration 백업을 만든다 (database.ts 참조).
 */
import type Database from 'better-sqlite3';
import { toSearchKey, toChosungKey, toPathSearchKey } from '../search/normalize';

export type Migration = {
  /** user_version 순서와 일치해야 하는 1부터의 버전 */
  version: number;
  name: string;
  /** DDL/스키마 변경 (트랜잭션 첫 단계) */
  sql: string;
  /** DDL 이후 같은 트랜잭션에서 실행되는 데이터 이관 (선택) */
  backfill?: (db: Database.Database) => void;
  /** backfill 이후 같은 트랜잭션에서 실행되는 DDL (선택) */
  postSql?: string;
  /** postSql 이후 같은 트랜잭션에서 실행되는 검증. 실패하면 통째로 롤백된다 (선택) */
  verify?: (db: Database.Database) => void;
};

/**
 * 스키마 v1 — SPEC-LEARN §8.1 관계 개요 + settings + notes FTS5.
 * 모든 엔티티: id(TEXT PK), created_at/updated_at(ISO8601), deleted_at(소프트 삭제, NULL=활성).
 */
const V1_SQL = `
CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE terms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) > 0 AND length(name) <= 200),
  starts_at TEXT,
  ends_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);

CREATE TABLE courses (
  id TEXT PRIMARY KEY,
  term_id TEXT NOT NULL REFERENCES terms(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) > 0 AND length(name) <= 200),
  instructor TEXT,
  color TEXT,
  icon TEXT,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);
CREATE INDEX idx_courses_term ON courses(term_id);

CREATE TABLE lectures (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  week INTEGER CHECK (week IS NULL OR (week >= 1 AND week <= 100)),
  title TEXT NOT NULL CHECK (length(title) > 0 AND length(title) <= 300),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);
CREATE INDEX idx_lectures_course ON lectures(course_id);

CREATE TABLE materials (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  lecture_id TEXT REFERENCES lectures(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (length(title) > 0 AND length(title) <= 300),
  file_path TEXT,
  mime_type TEXT,
  indexed INTEGER NOT NULL DEFAULT 0 CHECK (indexed IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);
CREATE INDEX idx_materials_course ON materials(course_id);
CREATE INDEX idx_materials_lecture ON materials(lecture_id);

CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (length(title) > 0 AND length(title) <= 500),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
  due_at TEXT,
  recurrence TEXT NOT NULL DEFAULT 'none' CHECK (recurrence IN ('none', 'daily', 'weekly', 'monthly')),
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);
CREATE INDEX idx_tasks_course ON tasks(course_id);
CREATE INDEX idx_tasks_due ON tasks(due_at) WHERE deleted_at IS NULL;

CREATE TABLE subtasks (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) > 0 AND length(title) <= 500),
  done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_subtasks_task ON subtasks(task_id);

CREATE TABLE exams (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) > 0 AND length(title) <= 300),
  held_at TEXT NOT NULL,
  place TEXT,
  weight_pct REAL CHECK (weight_pct IS NULL OR (weight_pct >= 0 AND weight_pct <= 100)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);
CREATE INDEX idx_exams_course ON exams(course_id);
CREATE INDEX idx_exams_held_at ON exams(held_at) WHERE deleted_at IS NULL;

CREATE TABLE exam_scopes (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (length(label) > 0 AND length(label) <= 300),
  content TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_exam_scopes_exam ON exam_scopes(exam_id);

CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT '' CHECK (length(title) <= 300),
  content_md TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);
CREATE INDEX idx_notes_course ON notes(course_id);

-- 노트 전문 검색 (contentless-delete 외부 콘텐츠 FTS5, 트리거로 동기화)
-- trigram 토크나이저: 한국어/영문 모두 부분 문자열 검색을 지원한다 (SPEC-SEARCH-008 기반)
CREATE VIRTUAL TABLE notes_fts USING fts5(title, content_md, content='notes', content_rowid='rowid', tokenize='trigram');
CREATE TRIGGER notes_ai AFTER INSERT ON notes BEGIN
  INSERT INTO notes_fts(rowid, title, content_md) VALUES (new.rowid, new.title, new.content_md);
END;
CREATE TRIGGER notes_ad AFTER DELETE ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, title, content_md) VALUES ('delete', old.rowid, old.title, old.content_md);
END;
CREATE TRIGGER notes_au AFTER UPDATE ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, title, content_md) VALUES ('delete', old.rowid, old.title, old.content_md);
  INSERT INTO notes_fts(rowid, title, content_md) VALUES (new.rowid, new.title, new.content_md);
END;

CREATE TABLE mistakes (
  id TEXT PRIMARY KEY,
  course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'exam' CHECK (source IN ('exam', 'task', 'other')),
  problem_md TEXT NOT NULL CHECK (length(problem_md) > 0),
  user_answer_md TEXT,
  correct_answer_md TEXT,
  cause_tag TEXT CHECK (cause_tag IS NULL OR cause_tag IN ('concept', 'careless', 'time', 'memory')),
  review_1d_at TEXT,
  review_3d_at TEXT,
  review_7d_at TEXT,
  review_30d_at TEXT,
  wrong_again_count INTEGER NOT NULL DEFAULT 0 CHECK (wrong_again_count >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);
CREATE INDEX idx_mistakes_course ON mistakes(course_id);

CREATE TABLE tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE CHECK (length(name) > 0 AND length(name) <= 100),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE note_tags (
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (note_id, tag_id)
);

-- 엔티티 상호 참조 (SPEC-LEARN-013): from/to는 kind+id 쌍
CREATE TABLE links (
  id TEXT PRIMARY KEY,
  from_kind TEXT NOT NULL CHECK (from_kind IN ('course', 'lecture', 'material', 'task', 'exam', 'note', 'mistake')),
  from_id TEXT NOT NULL,
  to_kind TEXT NOT NULL CHECK (to_kind IN ('course', 'lecture', 'material', 'task', 'exam', 'note', 'mistake')),
  to_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (from_kind, from_id, to_kind, to_id)
);
CREATE INDEX idx_links_from ON links(from_kind, from_id);
CREATE INDEX idx_links_to ON links(to_kind, to_id);

CREATE TABLE calendar_events (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL DEFAULT 'local' CHECK (source IN ('local', 'microsoft-todo', 'google-calendar')),
  source_id TEXT,
  title TEXT NOT NULL CHECK (length(title) > 0 AND length(title) <= 500),
  starts_at TEXT NOT NULL,
  ends_at TEXT,
  all_day INTEGER NOT NULL DEFAULT 0 CHECK (all_day IN (0, 1)),
  ref_kind TEXT CHECK (ref_kind IS NULL OR ref_kind IN ('exam', 'task')),
  ref_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);
CREATE INDEX idx_calendar_starts ON calendar_events(starts_at) WHERE deleted_at IS NULL;
`;

/**
 * 스키마 v2 — 파일 인덱스 (GOAL-3-1).
 * SPEC-SEARCH-001/004/005/012/013. 인덱스는 파생 데이터 — 언제든 재생성 가능.
 */
const V2_SQL = `
CREATE TABLE indexed_roots (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  path_key TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL CHECK (length(display_name) > 0 AND length(display_name) <= 300),
  status TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle', 'scanning', 'paused', 'interrupted', 'error')),
  added_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_scanned_at TEXT,
  file_count INTEGER NOT NULL DEFAULT 0,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE indexed_files (
  id INTEGER PRIMARY KEY,
  root_id TEXT NOT NULL REFERENCES indexed_roots(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  path_key TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) > 0 AND length(name) <= 500),
  ext TEXT NOT NULL DEFAULT '' CHECK (length(ext) <= 50),
  kind TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('document', 'image', 'other')),
  size INTEGER NOT NULL CHECK (size >= 0),
  mtime_ms INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'error')),
  error TEXT,
  indexed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (root_id, path_key)
);
CREATE INDEX idx_indexed_files_root ON indexed_files(root_id);
CREATE INDEX idx_indexed_files_name ON indexed_files(name COLLATE NOCASE);
CREATE INDEX idx_indexed_files_ext ON indexed_files(ext);
CREATE INDEX idx_indexed_files_mtime ON indexed_files(mtime_ms);
`;

/**
 * 스키마 v3 — 파일 검색 (GOAL-3-2).
 * - indexed_files에 검색 키 컬럼 추가: name_key(NFC+소문자+공백제거), chosung_key(초성), path_search_key
 * - indexed_files_fts(외부 콘텐츠 FTS5, trigram): name_key/path_search_key. 트리거로 원본과 동기화
 * - 검색 이력 / 즐겨찾기 테이블
 * - trigram은 3글자 미만 부분문자열을 매칭하지 못하므로, 짧은 질의/초성 질의는
 *   instr() 기반 폴백을 사용한다 (search.ts 참조). FTS 오류는 발생하지 않는다.
 *
 * 표시 철자(name/path)는 절대 바꾸지 않는다. 키 컬럼은 매칭 전용 파생 데이터다.
 */
const V3_SQL = `
ALTER TABLE indexed_files ADD COLUMN name_key TEXT NOT NULL DEFAULT '';
ALTER TABLE indexed_files ADD COLUMN chosung_key TEXT NOT NULL DEFAULT '';
ALTER TABLE indexed_files ADD COLUMN path_search_key TEXT NOT NULL DEFAULT '';

CREATE TABLE search_history (
  id INTEGER PRIMARY KEY,
  query TEXT NOT NULL CHECK (length(query) > 0 AND length(query) <= 200),
  searched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_search_history_searched_at ON search_history(searched_at DESC);

CREATE TABLE search_favorites (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('query', 'folder', 'file')),
  target TEXT NOT NULL CHECK (length(target) > 0 AND length(target) <= 32767),
  label TEXT NOT NULL CHECK (length(label) > 0 AND length(label) <= 300),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (kind, target)
);
`;

/** v2 DB의 기존 행들에 검색 키를 채운다 (같은 트랜잭션). 표시 철자는 그대로. */
function backfillSearchKeys(db: Database.Database): void {
  const rows = db.prepare('SELECT id, name, path FROM indexed_files').all() as {
    id: number;
    name: string;
    path: string;
  }[];
  const update = db.prepare(
    'UPDATE indexed_files SET name_key = ?, chosung_key = ?, path_search_key = ? WHERE id = ?',
  );
  for (const row of rows) {
    update.run(toSearchKey(row.name), toChosungKey(row.name), toPathSearchKey(row.path), row.id);
  }
}

const V3_POST_SQL = `
CREATE VIRTUAL TABLE indexed_files_fts USING fts5(
  name_key,
  path_search_key,
  content='indexed_files',
  content_rowid='id',
  tokenize='trigram'
);
CREATE TRIGGER indexed_files_ai AFTER INSERT ON indexed_files BEGIN
  INSERT INTO indexed_files_fts(rowid, name_key, path_search_key)
  VALUES (new.id, new.name_key, new.path_search_key);
END;
CREATE TRIGGER indexed_files_ad AFTER DELETE ON indexed_files BEGIN
  INSERT INTO indexed_files_fts(indexed_files_fts, rowid, name_key, path_search_key)
  VALUES ('delete', old.id, old.name_key, old.path_search_key);
END;
CREATE TRIGGER indexed_files_au AFTER UPDATE ON indexed_files BEGIN
  INSERT INTO indexed_files_fts(indexed_files_fts, rowid, name_key, path_search_key)
  VALUES ('delete', old.id, old.name_key, old.path_search_key);
  INSERT INTO indexed_files_fts(rowid, name_key, path_search_key)
  VALUES (new.id, new.name_key, new.path_search_key);
END;
-- 기존 행 백필 (트리거 생성 이후 1회 삽입). 해시/크기 일일이 확인하지 않고 한 번에 복제한다.
INSERT INTO indexed_files_fts(rowid, name_key, path_search_key)
SELECT id, name_key, path_search_key FROM indexed_files;
`;

/** FTS 인덱스가 원본과 일치하는지 검증한다. 불일치 시 예외 → 마이그레이션 전체 롤백. */
function verifySearchIndex(db: Database.Database): void {
  db.exec(`INSERT INTO indexed_files_fts(indexed_files_fts) VALUES('integrity-check')`);
  const row = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM indexed_files) AS files,
         (SELECT COUNT(*) FROM indexed_files_fts) AS fts,
         (SELECT COUNT(*) FROM indexed_files WHERE name_key = '' OR path_search_key = '') AS unkeyed`,
    )
    .get() as { files: number; fts: number; unkeyed: number };
  if (row.files !== row.fts) {
    throw new Error(`FTS 인덱스 불일치: files=${row.files}, fts=${row.fts}`);
  }
  if (row.unkeyed > 0) {
    throw new Error(`검색 키가 비어 있는 행이 ${row.unkeyed}건 있습니다.`);
  }
}

/**
 * 스키마 v4 — 문서 본문 추출/검색 (GOAL-4-1).
 * document_sections는 페이지/슬라이드/행 단위 원문과 검색 키를 함께 보관한다.
 * 원본 문서는 절대 변경하지 않으며, 추출 결과는 indexed_files의 파생 데이터다.
 */
const V4_SQL = `
CREATE TABLE document_extractions (
  file_id INTEGER PRIMARY KEY REFERENCES indexed_files(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('pending', 'running', 'done', 'empty', 'scanned', 'encrypted', 'corrupt', 'unsupported', 'too_large', 'unavailable', 'cancelled', 'timeout', 'error')),
  source_ext TEXT,
  sha256 TEXT,
  size INTEGER,
  mtime_ms INTEGER,
  text_length INTEGER NOT NULL DEFAULT 0,
  section_count INTEGER NOT NULL DEFAULT 0,
  parser TEXT,
  parser_version TEXT,
  error_code TEXT,
  error_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  started_at TEXT,
  completed_at TEXT
);
CREATE INDEX idx_document_extractions_state ON document_extractions(state);
CREATE INDEX idx_document_extractions_identity ON document_extractions(size, mtime_ms);

CREATE TABLE document_sections (
  id INTEGER PRIMARY KEY,
  file_id INTEGER NOT NULL REFERENCES indexed_files(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('page', 'slide', 'section', 'row')),
  label TEXT NOT NULL,
  text TEXT NOT NULL,
  search_key TEXT NOT NULL,
  char_start INTEGER NOT NULL,
  char_end INTEGER NOT NULL,
  UNIQUE(file_id, ordinal)
);
CREATE INDEX idx_document_sections_file ON document_sections(file_id);

CREATE VIRTUAL TABLE document_fts USING fts5(
  search_key,
  content='document_sections',
  content_rowid='id',
  tokenize='trigram'
);
CREATE TRIGGER document_sections_ai AFTER INSERT ON document_sections BEGIN
  INSERT INTO document_fts(rowid, search_key) VALUES (new.id, new.search_key);
END;
CREATE TRIGGER document_sections_ad AFTER DELETE ON document_sections BEGIN
  INSERT INTO document_fts(document_fts, rowid, search_key) VALUES ('delete', old.id, old.search_key);
END;
CREATE TRIGGER document_sections_au AFTER UPDATE ON document_sections BEGIN
  INSERT INTO document_fts(document_fts, rowid, search_key) VALUES ('delete', old.id, old.search_key);
  INSERT INTO document_fts(rowid, search_key) VALUES (new.id, new.search_key);
END;
`;

const DOCUMENT_EXTS = ['.pdf', '.docx', '.pptx', '.txt', '.md', '.csv'];

/** 기존 인덱스 파일에 추출 상태를 추가한다. 기존 본문/검색 데이터는 건드리지 않는다. */
function backfillDocumentExtractions(db: Database.Database): void {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO document_extractions (file_id, state, source_ext)
     SELECT id, 'pending', ext FROM indexed_files WHERE status = 'ok' AND ext = ?`,
  );
  for (const ext of DOCUMENT_EXTS) insert.run(ext);
}

function verifyDocumentIndex(db: Database.Database): void {
  db.exec(`INSERT INTO document_fts(document_fts) VALUES('integrity-check')`);
  db.exec(`INSERT INTO indexed_files_fts(indexed_files_fts) VALUES('integrity-check')`);
}

/** 스키마 v5 — 문서 뷰어의 최근 파일 (GOAL-4-2). */
const V5_SQL = `
CREATE TABLE recent_documents (
  file_id INTEGER PRIMARY KEY REFERENCES indexed_files(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL DEFAULT 1,
  opened_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_recent_documents_opened_at ON recent_documents(opened_at DESC);
`;

/**
 * 스키마 v6 — 선택적 로컬 OCR + 문서 메타데이터 (GOAL-4-3).
 * - document_sections.source: 'native'(신뢰 텍스트) | 'ocr'(OCR 파생). OCR은 native를 절대 덮어쓰지 않는다.
 * - document_ocr: 파일별 OCR 실행 상태/진행. 재시작 시 running→pending으로 되돌려 재개(기존 OCR 섹션은 건너뜀).
 * - file_tags / file_bookmarks: 사용자 메타데이터. 모두 indexed_files cascade.
 */
const V6_SQL = `
ALTER TABLE document_sections ADD COLUMN source TEXT NOT NULL DEFAULT 'native';

CREATE TABLE document_ocr (
  file_id INTEGER PRIMARY KEY REFERENCES indexed_files(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('pending', 'running', 'done', 'cancelled', 'timeout', 'error')),
  source_ext TEXT,
  sha256 TEXT,
  size INTEGER,
  mtime_ms INTEGER,
  langs TEXT NOT NULL DEFAULT 'kor+eng',
  engine TEXT,
  engine_version TEXT,
  pages_total INTEGER NOT NULL DEFAULT 0,
  pages_done INTEGER NOT NULL DEFAULT 0,
  ocr_text_length INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  started_at TEXT,
  completed_at TEXT,
  error_code TEXT,
  error_message TEXT
);
CREATE INDEX idx_document_ocr_state ON document_ocr(state);

CREATE TABLE file_tags (
  file_id INTEGER NOT NULL REFERENCES indexed_files(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  tag_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (file_id, tag_key)
);
CREATE INDEX idx_file_tags_tag ON file_tags(tag_key);

CREATE TABLE file_bookmarks (
  id INTEGER PRIMARY KEY,
  file_id INTEGER NOT NULL REFERENCES indexed_files(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  label TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (file_id, ordinal)
);
CREATE INDEX idx_file_bookmarks_file ON file_bookmarks(file_id, ordinal);
`;

/**
 * 스키마 v7 — 학습 관리 보드 상태/시험 준비 체크리스트 (GOAL-5-1).
 * - tasks.status: 칸반 보드의 할 일/진행 중/완료. 완료는 completed_at과 함께 관리한다.
 * - exam_prep_items: 시험별 준비 항목. exam_scopes(범위)와 용도를 분리한다.
 */
const V7_SQL = `
ALTER TABLE tasks ADD COLUMN status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done'));
CREATE INDEX idx_tasks_status ON tasks(status) WHERE deleted_at IS NULL;

ALTER TABLE exam_scopes ADD COLUMN lecture_id TEXT REFERENCES lectures(id) ON DELETE SET NULL;
CREATE INDEX idx_exam_scopes_lecture ON exam_scopes(lecture_id);

CREATE TABLE exam_prep_items (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) > 0 AND length(title) <= 300),
  done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_exam_prep_exam ON exam_prep_items(exam_id);
`;

/**
 * 스키마 v8 — 캘린더 리마인더/부가 필드 (GOAL-5-2).
 * calendar_events는 v1에 이미 존재하므로 재생성하지 않고 누락 컬럼만 추가한다.
 * - calendar_events: description/location/color/remind_minutes 추가.
 * - tasks.remind_minutes / exams.remind_minutes: 리마인더 리드 타임(분). 0이면 미설정.
 */
const V8_SQL = `
ALTER TABLE tasks ADD COLUMN remind_minutes INTEGER NOT NULL DEFAULT 0 CHECK (remind_minutes IN (0, 15, 30, 60, 120, 1440));
ALTER TABLE exams ADD COLUMN remind_minutes INTEGER NOT NULL DEFAULT 0 CHECK (remind_minutes IN (0, 15, 30, 60, 120, 1440));

ALTER TABLE calendar_events ADD COLUMN description TEXT;
ALTER TABLE calendar_events ADD COLUMN location TEXT;
ALTER TABLE calendar_events ADD COLUMN color TEXT;
ALTER TABLE calendar_events ADD COLUMN remind_minutes INTEGER NOT NULL DEFAULT 0 CHECK (remind_minutes IN (0, 15, 30, 60, 120, 1440));
`;

/**
 * 스키마 v9 — 노트/오답노트/엔티티 연결 (GOAL-5-3).
 * v1의 notes/mistakes/tags/note_tags/links는 재사용하고, 누락된 폴더·북마크·이미지·
 * 복습 상태만 비파괴적으로 추가한다. links는 'document'(인덱스 파일) 연결을 위해
 * CHECK 제약만 확장하며 기존 행은 그대로 이관한다.
 */
const V9_SQL = `
CREATE TABLE note_folders (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) > 0 AND length(name) <= 200),
  color TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);
CREATE INDEX idx_note_folders_active ON note_folders(position) WHERE deleted_at IS NULL;

ALTER TABLE notes ADD COLUMN folder_id TEXT REFERENCES note_folders(id) ON DELETE SET NULL;
ALTER TABLE notes ADD COLUMN bookmarked INTEGER NOT NULL DEFAULT 0 CHECK (bookmarked IN (0, 1));
CREATE INDEX idx_notes_folder ON notes(folder_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_notes_bookmarked ON notes(bookmarked) WHERE deleted_at IS NULL;

ALTER TABLE mistakes ADD COLUMN due_at TEXT;
ALTER TABLE mistakes ADD COLUMN last_reviewed_at TEXT;
ALTER TABLE mistakes ADD COLUMN completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1));
CREATE INDEX idx_mistakes_due ON mistakes(due_at) WHERE deleted_at IS NULL;

CREATE TABLE mistake_images (
  id TEXT PRIMARY KEY,
  mistake_id TEXT NOT NULL REFERENCES mistakes(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) <= 300),
  mime TEXT NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
  size INTEGER NOT NULL CHECK (size > 0 AND size <= 5242880),
  data BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_mistake_images_mistake ON mistake_images(mistake_id);

CREATE TABLE links_v9 (
  id TEXT PRIMARY KEY,
  from_kind TEXT NOT NULL CHECK (from_kind IN ('course', 'lecture', 'material', 'task', 'exam', 'note', 'mistake', 'document')),
  from_id TEXT NOT NULL,
  to_kind TEXT NOT NULL CHECK (to_kind IN ('course', 'lecture', 'material', 'task', 'exam', 'note', 'mistake', 'document')),
  to_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (from_kind, from_id, to_kind, to_id)
);
INSERT INTO links_v9 (id, from_kind, from_id, to_kind, to_id, created_at)
  SELECT id, from_kind, from_id, to_kind, to_id, created_at FROM links;
DROP TABLE links;
ALTER TABLE links_v9 RENAME TO links;
CREATE INDEX idx_links_from ON links(from_kind, from_id);
CREATE INDEX idx_links_to ON links(to_kind, to_id);
`;

function verifyNotesSchema(db: Database.Database): void {
  db.exec(`INSERT INTO notes_fts(notes_fts) VALUES('integrity-check')`);
  const counts = db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM links) AS links, (SELECT COUNT(*) FROM notes) AS notes,
              (SELECT COUNT(*) FROM mistakes) AS mistakes`,
    )
    .get() as { links: number; notes: number; mistakes: number };
  if (counts.links < 0 || counts.notes < 0 || counts.mistakes < 0) {
    throw new Error('노트 스키마 검증에 실패했습니다.');
  }
}

/**
 * 스키마 v10 — provider 연동 프레임워크 (GOAL-6-1).
 * 자격증명은 DB에 저장하지 않는다(safeStorage 전용). 여기에는 계정 상태·커서·가져온 항목·충돌만 둔다.
 */
const V10_SQL = `
CREATE TABLE sync_accounts (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('microsoft-todo','onedrive','google-drive','gmail','google-calendar')),
  label TEXT NOT NULL CHECK (length(label) > 0 AND length(label) <= 200),
  state TEXT NOT NULL CHECK (state IN ('disconnected','connecting','connected','syncing','error','reauth-required')),
  scopes TEXT NOT NULL DEFAULT '[]',
  cursor TEXT,
  last_sync_at TEXT,
  last_error_code TEXT,
  last_error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_sync_accounts_provider ON sync_accounts(provider);

CREATE TABLE sync_imports (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES sync_accounts(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL CHECK (length(external_id) > 0 AND length(external_id) <= 500),
  kind TEXT NOT NULL CHECK (kind IN ('task','event','file','message','other')),
  title TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL DEFAULT '{}',
  external_updated_at TEXT,
  local_edited INTEGER NOT NULL DEFAULT 0 CHECK (local_edited IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (account_id, external_id)
);
CREATE INDEX idx_sync_imports_account ON sync_imports(account_id);

CREATE TABLE sync_conflicts (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES sync_accounts(id) ON DELETE CASCADE,
  import_id TEXT NOT NULL REFERENCES sync_imports(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  local_title TEXT NOT NULL DEFAULT '',
  remote_title TEXT NOT NULL DEFAULT '',
  remote_payload TEXT NOT NULL DEFAULT '{}',
  detected_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  resolution TEXT CHECK (resolution IS NULL OR resolution IN ('local','remote','both')),
  UNIQUE (import_id)
);
CREATE INDEX idx_sync_conflicts_account ON sync_conflicts(account_id);
`;

/** 스키마 v11 — Microsoft 제공자용 명시적 쓰기 동의와 승인된 OneDrive 폴더 (GOAL-6-2). */
const V11_SQL = `
ALTER TABLE sync_accounts ADD COLUMN write_consented INTEGER NOT NULL DEFAULT 0 CHECK (write_consented IN (0, 1));
ALTER TABLE sync_accounts ADD COLUMN is_mock INTEGER NOT NULL DEFAULT 1 CHECK (is_mock IN (0, 1));

CREATE TABLE sync_onedrive_folders (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES sync_accounts(id) ON DELETE CASCADE,
  folder_id TEXT NOT NULL CHECK (length(folder_id) > 0 AND length(folder_id) <= 500),
  name TEXT NOT NULL CHECK (length(name) > 0 AND length(name) <= 300),
  approved_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (account_id, folder_id)
);
CREATE INDEX idx_sync_onedrive_folders_account ON sync_onedrive_folders(account_id);
`;

/** 스키마 v12 — Google 승인 폴더/캘린더 (GOAL-6-3). */
const V12_SQL = `
CREATE TABLE sync_google_folders (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES sync_accounts(id) ON DELETE CASCADE,
  folder_id TEXT NOT NULL CHECK (length(folder_id) > 0 AND length(folder_id) <= 500),
  name TEXT NOT NULL CHECK (length(name) > 0 AND length(name) <= 300),
  approved_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (account_id, folder_id)
);
CREATE INDEX idx_sync_google_folders_account ON sync_google_folders(account_id);

CREATE TABLE sync_google_calendars (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES sync_accounts(id) ON DELETE CASCADE,
  calendar_id TEXT NOT NULL CHECK (length(calendar_id) > 0 AND length(calendar_id) <= 500),
  name TEXT NOT NULL CHECK (length(name) > 0 AND length(name) <= 300),
  selected_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (account_id, calendar_id)
);
CREATE INDEX idx_sync_google_calendars_account ON sync_google_calendars(account_id);
`;

/** 스키마 v13 — AI provider 설정/채팅 세션 (GOAL-7-1). 자격증명은 DB에 저장하지 않는다. */
const V13_SQL = `
CREATE TABLE ai_providers (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('lmstudio','ollama','openai-compatible','openai','gemini','claude','openrouter','groq')),
  label TEXT NOT NULL CHECK (length(label) > 0 AND length(label) <= 200),
  base_url TEXT NOT NULL CHECK (length(base_url) > 0 AND length(base_url) <= 1000),
  manual_model_ids TEXT NOT NULL DEFAULT '[]',
  task_models TEXT NOT NULL DEFAULT '{"chat":null,"embedding":null,"reasoning":null}',
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE ai_sessions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '새 대화' CHECK (length(title) <= 300),
  system_prompt TEXT NOT NULL DEFAULT '',
  provider_id TEXT REFERENCES ai_providers(id) ON DELETE SET NULL,
  model_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at TEXT
);
CREATE INDEX idx_ai_sessions_active ON ai_sessions(updated_at DESC) WHERE deleted_at IS NULL;

CREATE TABLE ai_messages (
  id INTEGER PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES ai_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant','system')),
  content TEXT NOT NULL,
  reasoning TEXT,
  usage TEXT,
  latency_ms INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_ai_messages_session ON ai_messages(session_id, id);
`;

/** 스키마 v14 — RAG 임베딩 저장 (GOAL-7-2). 파생 데이터만 저장하며 원본은 변경하지 않는다. */
const V14_SQL = `
CREATE TABLE ai_embeddings (
  id TEXT PRIMARY KEY,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('document','note')),
  source_id TEXT NOT NULL,
  section_id INTEGER,
  chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
  content_hash TEXT NOT NULL,
  model_id TEXT NOT NULL,
  dimensions INTEGER NOT NULL CHECK (dimensions > 0),
  vector BLOB NOT NULL,
  chunk_text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (source_kind, source_id, chunk_index, model_id)
);
CREATE INDEX idx_ai_embeddings_model ON ai_embeddings(model_id);
CREATE INDEX idx_ai_embeddings_source ON ai_embeddings(source_kind, source_id);
ALTER TABLE ai_messages ADD COLUMN citations TEXT;
`;

/** 스키마 v15 — 에이전트 승인/감사 기록 (GOAL-7-3). */
const V15_SQL = `
CREATE TABLE agent_approvals (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  arguments_hash TEXT NOT NULL,
  target TEXT NOT NULL,
  risk TEXT NOT NULL CHECK (risk IN ('R0','R1','R2','R3')),
  description TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied','expired','consumed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_agent_approvals_session ON agent_approvals(session_id, status);

CREATE TABLE agent_audit (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  risk TEXT NOT NULL CHECK (risk IN ('R0','R1','R2','R3')),
  arguments TEXT NOT NULL DEFAULT '{}',
  ok INTEGER NOT NULL CHECK (ok IN (0,1)),
  error_code TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_agent_audit_session ON agent_audit(session_id, created_at);
`;

/** 스키마 v16 — 승인 카드에 표시할 영향 레코드 (GOAL-7-4). */
const V16_SQL = `ALTER TABLE agent_approvals ADD COLUMN affected TEXT NOT NULL DEFAULT '[]';`;

/**
 * 스키마 v17 — 계정/멀티디바이스 기반 (ACCOUNT-01).
 * 기존 로컬 데이터는 변경하지 않고 계정 테이블만 추가한다. Microsoft는 현재 범위에서 제외.
 */
const V17_SQL = `
CREATE TABLE cloud_accounts (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider = 'google'),
  provider_subject TEXT NOT NULL,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL,
  avatar_url TEXT,
  email_verified INTEGER NOT NULL DEFAULT 0,
  linked_at TEXT NOT NULL,
  UNIQUE (provider, provider_subject)
);
CREATE TABLE cloud_devices (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES cloud_accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'win32',
  arch TEXT NOT NULL CHECK (arch IN ('arm64', 'x64')),
  app_version TEXT NOT NULL,
  registered_at TEXT NOT NULL,
  last_sync_at TEXT,
  revoked_at TEXT
);
CREATE INDEX idx_cloud_devices_account ON cloud_devices(account_id, last_sync_at);
CREATE TABLE cloud_profiles (
  account_id TEXT PRIMARY KEY REFERENCES cloud_accounts(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  theme TEXT NOT NULL DEFAULT 'system',
  locale TEXT NOT NULL DEFAULT 'ko-KR',
  reduced_motion INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE cloud_sync_state (
  account_id TEXT NOT NULL REFERENCES cloud_accounts(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES cloud_devices(id) ON DELETE CASCADE,
  cursor TEXT,
  last_sync_at TEXT,
  status TEXT NOT NULL DEFAULT 'offline',
  message TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (account_id, device_id)
);
CREATE TABLE cloud_outbox (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES cloud_accounts(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES cloud_devices(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('upsert', 'delete')),
  payload TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);
CREATE INDEX idx_cloud_outbox_account ON cloud_outbox(account_id, created_at);
CREATE INDEX idx_cloud_outbox_entity ON cloud_outbox(account_id, kind, entity_id);
CREATE TABLE cloud_tombstones (
  account_id TEXT NOT NULL REFERENCES cloud_accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  deleted_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, kind, entity_id)
);
`;

/** 스키마 v18 — 충돌 레코드 (ACCOUNT-04). 자동 덮어쓰기 금지. */
const V18_SQL = `
CREATE TABLE cloud_conflicts (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES cloud_accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  local_payload TEXT NOT NULL,
  remote_payload TEXT NOT NULL,
  local_revision INTEGER NOT NULL,
  remote_revision INTEGER NOT NULL,
  detected_at TEXT NOT NULL,
  resolution TEXT
);
CREATE INDEX idx_cloud_conflicts_account ON cloud_conflicts(account_id, detected_at);
`;

/** 스키마 v19 — 원격 적용 흔적 (ACCOUNT-VERIFY-FINAL). 적용 직후 행을 로컬 변경으로 재수집하지 않는다. */
const V19_SQL = `
CREATE TABLE cloud_applied (
  account_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  row_stamp TEXT,
  deleted_stamp TEXT,
  applied_at TEXT NOT NULL,
  PRIMARY KEY (account_id, kind, entity_id)
);
`;

export const MIGRATIONS: Migration[] = [
  { version: 1, name: 'initial-schema-v1', sql: V1_SQL },
  { version: 2, name: 'index-schema-v2', sql: V2_SQL },
  {
    version: 3,
    name: 'search-fts-v3',
    sql: V3_SQL,
    backfill: backfillSearchKeys,
    postSql: V3_POST_SQL,
    verify: verifySearchIndex,
  },
  {
    version: 4,
    name: 'document-content-v4',
    sql: V4_SQL,
    backfill: backfillDocumentExtractions,
    verify: verifyDocumentIndex,
  },
  { version: 5, name: 'document-viewer-v5', sql: V5_SQL },
  { version: 6, name: 'ocr-and-metadata-v6', sql: V6_SQL, verify: verifyDocumentIndex },
  { version: 7, name: 'learning-management-v7', sql: V7_SQL },
  { version: 8, name: 'calendar-events-v8', sql: V8_SQL },
  { version: 9, name: 'notes-and-links-v9', sql: V9_SQL, verify: verifyNotesSchema },
  { version: 10, name: 'sync-framework-v10', sql: V10_SQL },
  { version: 11, name: 'microsoft-provider-v11', sql: V11_SQL },
  { version: 12, name: 'google-provider-v12', sql: V12_SQL },
  { version: 13, name: 'ai-providers-v13', sql: V13_SQL },
  { version: 14, name: 'rag-embeddings-v14', sql: V14_SQL },
  { version: 15, name: 'agent-approvals-v15', sql: V15_SQL },
  { version: 16, name: 'agent-approval-affected-v16', sql: V16_SQL },
  { version: 17, name: 'cloud-account-foundation-v17', sql: V17_SQL },
  { version: 18, name: 'cloud-conflicts-v18', sql: V18_SQL },
  { version: 19, name: 'cloud-applied-v19', sql: V19_SQL },
];

export const CURRENT_SCHEMA_VERSION = MIGRATIONS.reduce((max, m) => Math.max(max, m.version), 0);

/**
 * user_version이 fromVersion보다 큰 마이그레이션을 순서대로 적용한다.
 * 각 마이그레이션은 독립 트랜잭션 — 실패 시 그 마이그레이션만 롤백되고 예외가 전파된다.
 * @returns 적용된 버전 목록
 */
export function migrate(
  db: Database.Database,
  fromVersion: number,
  migrations: Migration[] = MIGRATIONS,
): number[] {
  const pending = migrations
    .filter((m) => m.version > fromVersion)
    .sort((a, b) => a.version - b.version);
  const applied: number[] = [];
  for (const migration of pending) {
    const run = db.transaction(() => {
      db.exec(migration.sql);
      migration.backfill?.(db);
      if (migration.postSql) {
        db.exec(migration.postSql);
      }
      migration.verify?.(db);
      db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(
        migration.version,
        migration.name,
      );
      db.pragma(`user_version = ${migration.version}`);
    });
    run();
    applied.push(migration.version);
  }
  return applied;
}
