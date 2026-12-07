/**
 * 노트 / 오답노트 / 엔티티 연결 화면 (GOAL-5-3).
 * 실제 learn IPC만 사용하며, 마크다운 미리보기는 안전한 React 렌더링을 사용한다.
 */
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { BookOpen, BookX, Link2, Plus, Search, Download, Upload, Star, Trash2, Image as ImageIcon, RotateCcw, Check } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { renderMarkdown } from '@/lib/markdown';
import { cn } from '@/lib/utils';
import type { Course, EntityKind, EntityLink, Mistake, Note, NoteFolder, NoteSearchResult, CourseProgress } from '../../shared/learn';

type Tab = 'notes' | 'mistakes' | 'links';
const CAUSE_LABEL = { concept: '개념', careless: '실수', time: '시간', memory: '암기' } as const;
const KIND_LABEL: Record<EntityKind, string> = {
  course: '과목', lecture: '강의', material: '자료', task: '할 일', exam: '시험',
  note: '노트', mistake: '오답', document: '문서',
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function NotesScreen({ initialTab = 'notes', onNavigate }: { initialTab?: Tab; onNavigate?: (route: 'tasks' | 'exams') => void }) {
  const [tab, setTab] = useState<Tab>(initialTab);
  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--sh-bg)] text-[var(--sh-text)]">
      <header className="shrink-0 border-b border-[var(--sh-border)] px-5 pb-3 pt-4">
        <h1 className="text-lg font-semibold">학습 노트</h1>
        <nav aria-label="노트 섹션" className="mt-3 flex gap-1.5">
          {([
            ['notes', '노트', BookOpen],
            ['mistakes', '오답노트', BookX],
            ['links', '연결·진도', Link2],
          ] as const).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              aria-current={tab === key ? 'page' : undefined}
              onClick={() => setTab(key)}
              className={cn('inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm',
                tab === key ? 'bg-[var(--sh-accent-solid)] text-[var(--sh-on-accent)]' : 'text-[var(--sh-text-muted)] hover:bg-[var(--sh-surface-2)]')}
            >
              <Icon className="size-4" aria-hidden="true" />{label}
            </button>
          ))}
        </nav>
      </header>
      <div className="min-h-0 flex-1 overflow-hidden">
        {tab === 'notes' && <NotesPanel />}
        {tab === 'mistakes' && <MistakesPanel onNavigate={onNavigate} />}
        {tab === 'links' && <LinksPanel onNavigate={onNavigate} />}
      </div>
    </div>
  );
}

type Draft = { title: string; contentMd: string; courseId: string; folderId: string; tags: string };

function NotesPanel() {
  const api = window.studyhub?.learn;
  const [notes, setNotes] = useState<Note[]>([]);
  const [folders, setFolders] = useState<NoteFolder[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>({ title: '', contentMd: '', courseId: '', folderId: '', tags: '' });
  const [mode, setMode] = useState<'edit' | 'preview' | 'split'>('split');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<NoteSearchResult[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestDraft = useRef<Draft>(draft);
  const selectedRef = useRef<string | null>(null);
  useEffect(() => {
    latestDraft.current = draft;
    selectedRef.current = selectedId;
  }, [draft, selectedId]);

  const reload = useCallback(async () => {
    if (!api) return;
    try {
      const [noteList, folderList, courseList] = await Promise.all([
        api.listNotes(), api.listFolders(), api.listCourses(),
      ]);
      setNotes(noteList.items);
      setFolders(folderList.items);
      setCourses(courseList.items);
      setError('');
    } catch (e) { setError(errorMessage(e)); }
  }, [api]);

  useEffect(() => {
    void (async () => { await reload(); })();
  }, [reload]);

  const toDraft = (note: Note): Draft => ({
    title: note.title, contentMd: note.contentMd, courseId: note.courseId ?? '',
    folderId: note.folderId ?? '', tags: note.tags.join(', '),
  });

  const selectNote = (note: Note) => {
    setSelectedId(note.id);
    setDraft(toDraft(note));
  };

  const saveNow = useCallback(async (target: string, value: Draft) => {
    if (!api || !target) return false;
    setSaving(true);
    try {
      await api.updateNote(target, {
        title: value.title,
        contentMd: value.contentMd,
        courseId: value.courseId || null,
        folderId: value.folderId || null,
        tags: value.tags.split(',').map((t) => t.trim()).filter(Boolean),
      });
      setError('');
      await reload();
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally { setSaving(false); }
  }, [api, reload]);

  // 자동 저장: 변경 후 700ms 디바운스. 언마운트/선택 변경 시에도 최신 초안을 저장한다.
  useEffect(() => {
    if (!selectedId) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { void saveNow(selectedId, draft); }, 700);
    return () => { if (saveTimer.current) clearTimeout(saveTimer.current); };
  }, [draft, selectedId, saveNow]);

  useEffect(() => () => {
    const target = selectedRef.current;
    if (target) void saveNow(target, latestDraft.current);
  }, [saveNow]);

  // 재시작 요청은 열려 있는 노트의 최신 초안 저장이 끝날 때까지 기다린다.
  useEffect(() => {
    const flush = (event: Event) => {
      const target = selectedRef.current;
      if (!target) return;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      (event as CustomEvent<Promise<boolean>[]>).detail.push(saveNow(target, latestDraft.current));
    };
    window.addEventListener('studyhub:flush-saves', flush);
    return () => window.removeEventListener('studyhub:flush-saves', flush);
  }, [saveNow]);

  const create = async () => {
    if (!api) return;
    try {
      const note = await api.createNote({ title: '새 노트', contentMd: '', courseId: null, folderId: null });
      selectNote(note);
      await reload();
    } catch (e) { setError(errorMessage(e)); }
  };

  const search = async () => {
    if (!api || !query.trim()) return;
    try {
      const found = await api.searchNotes(query.trim(), 50);
      setResults(found.items);
    } catch (e) { setError(errorMessage(e)); }
  };

  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !api) return;
    try {
      const contentMd = await file.text();
      const note = await api.importNote({ name: file.name, contentMd });
      selectNote(note);
      await reload();
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
      toast.success('MD 파일을 노트로 가져왔습니다.');
    } catch (e) { setError(errorMessage(e)); }
  };

  const exportAll = async () => {
    if (!api) return;
    try {
      const { markdown } = await api.exportNotes();
      const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'studyhub-notes.md';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) { setError(errorMessage(e)); }
  };

  const remove = async () => {
    if (!api || !selectedId || !window.confirm('이 노트를 휴지통으로 이동할까요?')) return;
    try {
      await api.deleteNote(selectedId);
      setSelectedId(null);
      setDraft({ title: '', contentMd: '', courseId: '', folderId: '', tags: '' });
      await reload();
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
    } catch (e) { setError(errorMessage(e)); }
  };

  useEffect(() => {
    const onNew = () => { void create(); };
    const onOpen = (event: Event) => {
      const noteId = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (!noteId || !api) return;
      void api.getNote(noteId).then((found) => { if (found) selectNote(found); });
    };
    window.addEventListener('studyhub:new-note', onNew);
    window.addEventListener('studyhub:open-note', onOpen);
    return () => {
      window.removeEventListener('studyhub:new-note', onNew);
      window.removeEventListener('studyhub:open-note', onOpen);
    };
    // create/selectNote는 최신 notes/api를 사용하므로 의도적으로 제외
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes, api]);

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-64 shrink-0 flex-col border-r border-[var(--sh-border)] bg-[var(--sh-surface)]/50">
        <div className="flex gap-1.5 p-2">
          <Button size="xs" onClick={() => void create()}><Plus className="size-3" aria-hidden="true" />새 노트</Button>
          <Button size="xs" variant="outline" onClick={() => fileInput.current?.click()}><Upload className="size-3" aria-hidden="true" />가져오기</Button>
          <input ref={fileInput} type="file" accept=".md,.txt,text/markdown,text/plain" className="hidden" onChange={(e) => void importFile(e)} aria-label="MD 파일 가져오기" />
        </div>
        <div className="flex gap-1 px-2 pb-2">
          <Input aria-label="노트 검색" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void search()} placeholder="노트 검색" className="h-8" />
          <Button size="icon-xs" variant="outline" onClick={() => void search()} aria-label="검색"><Search className="size-3" /></Button>
        </div>
        {results.length > 0 && (
          <div className="border-b border-[var(--sh-border)] px-2 pb-2 text-xs">
            <p className="mb-1 text-[var(--sh-text-faint)]">검색 결과 {results.length}건</p>
            {results.map((r) => (
              <button key={r.id} type="button" onClick={() => { const found = notes.find((n) => n.id === r.id); if (found) selectNote(found); }} className="block w-full truncate rounded p-1 text-left hover:bg-[var(--sh-surface-2)]">{r.title} — {r.snippet}</button>
            ))}
          </div>
        )}
        <ul className="min-h-0 flex-1 overflow-auto p-2 text-sm" aria-label="노트 목록">
          {notes.length === 0 && <li className="p-3 text-xs text-[var(--sh-text-faint)]">아직 노트가 없습니다. “새 노트”를 눌러 작성하세요.</li>}
          {notes.map((note) => (
            <li key={note.id}>
              <button type="button" onClick={() => selectNote(note)}
                className={cn('mb-1 flex w-full items-center gap-1 rounded-md px-2 py-1.5 text-left',
                  selectedId === note.id ? 'bg-[var(--sh-accent-solid)] text-[var(--sh-on-accent)]' : 'hover:bg-[var(--sh-surface-2)]')}>
                <span className="truncate">{note.title || '제목 없음'}</span>
                {note.bookmarked && <Star className="ml-auto size-3 shrink-0 fill-current" aria-label="북마크" />}
              </button>
            </li>
          ))}
        </ul>
        <div className="border-t border-[var(--sh-border)] p-2">
          <Button size="xs" variant="ghost" onClick={() => void exportAll()} className="w-full"><Download className="size-3" aria-hidden="true" />전체 MD 내보내기</Button>
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col" aria-label="노트 편집">
        {!selectedId ? (
          <div className="flex h-full items-center justify-center text-sm text-[var(--sh-text-faint)]">노트를 선택하거나 새로 만드세요.</div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b border-[var(--sh-border)] p-2">
              <Input aria-label="노트 제목" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className="h-8 max-w-sm" />
              <select aria-label="과목" value={draft.courseId} onChange={(e) => setDraft({ ...draft, courseId: e.target.value })} className="h-8 rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-xs">
                <option value="">과목 없음</option>
                {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <select aria-label="폴더" value={draft.folderId} onChange={(e) => setDraft({ ...draft, folderId: e.target.value })} className="h-8 rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-xs">
                <option value="">폴더 없음</option>
                {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
              <Input aria-label="태그" value={draft.tags} onChange={(e) => setDraft({ ...draft, tags: e.target.value })} placeholder="태그, 쉼표 구분" className="h-8 w-40" />
              <select aria-label="보기 모드" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} className="h-8 rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-xs">
                <option value="split">분할</option><option value="edit">편집</option><option value="preview">미리보기</option>
              </select>
              <Button size="icon-xs" variant="ghost" aria-label="북마크 전환" onClick={() => {
                const note = notes.find((n) => n.id === selectedId);
                if (note) void api?.bookmarkNote(note.id, !note.bookmarked).then(reload);
              }}><Star className="size-4" /></Button>
              <Button size="icon-xs" variant="ghost" aria-label="노트 삭제" onClick={() => void remove()}><Trash2 className="size-4" /></Button>
              <span className="ml-auto text-xs text-[var(--sh-text-faint)]" role="status">{saving ? '저장 중…' : '자동 저장됨'}</span>
            </div>
            {error && <p role="alert" className="border-b border-[var(--sh-border)] bg-[var(--sh-danger)]/10 px-3 py-1 text-xs text-[var(--sh-danger-text)]">{error}</p>}
            <div className={cn('grid min-h-0 flex-1', mode === 'split' ? 'grid-cols-2 divide-x divide-[var(--sh-border)]' : 'grid-cols-1')}>
              {mode !== 'preview' && (
                <textarea aria-label="마크다운 편집" value={draft.contentMd} onChange={(e) => setDraft({ ...draft, contentMd: e.target.value })}
                  className="h-full w-full resize-none bg-[var(--sh-surface)] p-4 font-mono text-sm leading-relaxed outline-none" placeholder="# 제목\n\n내용을 입력하세요…" />
              )}
              {mode !== 'edit' && (
                <div aria-label="마크다운 미리보기" className="h-full overflow-auto p-4 text-sm">
                  {draft.contentMd.trim() ? renderMarkdown(draft.contentMd) : <p className="text-[var(--sh-text-faint)]">미리보기할 내용이 없습니다.</p>}
                </div>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function MistakesPanel({ onNavigate }: { onNavigate?: (route: 'tasks' | 'exams') => void }) {
  const api = window.studyhub?.learn;
  const [items, setItems] = useState<Mistake[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState({ courseId: '', source: 'exam', problemMd: '', userAnswerMd: '', correctAnswerMd: '', causeTag: '' });
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const imageInput = useRef<HTMLInputElement>(null);
  const [thumbs, setThumbs] = useState<{ id: string; url: string }[]>([]);

  const reload = useCallback(async () => {
    if (!api) return;
    try {
      const [list, cs] = await Promise.all([api.listMistakes(), api.listCourses()]);
      setItems(list.items);
      setCourses(cs.items);
    } catch (e) { setError(errorMessage(e)); }
  }, [api]);
  useEffect(() => {
    void (async () => { await reload(); })();
  }, [reload]);

  const selected = items.find((m) => m.id === selectedId) ?? null;

  useEffect(() => {
    let alive = true;
    const urls: string[] = [];
    void (async () => {
      if (!selected) { setThumbs([]); return; }
      const list = await Promise.all(selected.attachments.map(async (a) => {
        const data = await api?.getMistakeImage(a.id);
        if (!data) return null;
        const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(data.dataBase64), (c) => c.charCodeAt(0))], { type: data.mime }));
        urls.push(url);
        return { id: a.id, url };
      }));
      if (alive) setThumbs(list.filter((x): x is { id: string; url: string } => x !== null));
    })();
    return () => { alive = false; urls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [selected, api]);

  const create = async () => {
    if (!api || !form.problemMd.trim()) return;
    try {
      const created = await api.createMistake({
        courseId: form.courseId || null, source: form.source, problemMd: form.problemMd,
        userAnswerMd: form.userAnswerMd || null, correctAnswerMd: form.correctAnswerMd || null,
        causeTag: form.causeTag || null,
      });
      setCreating(false);
      setSelectedId(created.id);
      await reload();
    } catch (e) { setError(errorMessage(e)); }
  };
  const addImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !selectedId || !api) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      bytes.forEach((b) => { binary += String.fromCharCode(b); });
      await api.addMistakeImage(selectedId, { name: file.name, mime: file.type, dataBase64: btoa(binary) });
      await reload();
    } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-72 shrink-0 flex-col border-r border-[var(--sh-border)] bg-[var(--sh-surface)]/50">
        <div className="flex gap-1.5 p-2">
          <Button size="xs" onClick={() => setCreating(true)}><Plus className="size-3" />오답 추가</Button>
          {(onNavigate) && <Button size="xs" variant="ghost" onClick={() => onNavigate('exams')}>시험 보기</Button>}
        </div>
        {error && <p role="alert" className="px-2 pb-2 text-xs text-[var(--sh-danger-text)]">{error}</p>}
        <ul className="min-h-0 flex-1 overflow-auto p-2 text-sm" aria-label="오답 목록">
          {items.length === 0 && <li className="p-3 text-xs text-[var(--sh-text-faint)]">등록된 오답이 없습니다.</li>}
          {items.map((m) => (
            <li key={m.id}>
              <button type="button" onClick={() => setSelectedId(m.id)}
                className={cn('mb-1 w-full rounded-md px-2 py-1.5 text-left', selectedId === m.id ? 'bg-[var(--sh-accent-solid)] text-[var(--sh-on-accent)]' : 'hover:bg-[var(--sh-surface-2)]')}>
                <span className="line-clamp-2 block text-xs">{m.problemMd}</span>
                <span className="text-[10px] opacity-70">{m.causeTag ? CAUSE_LABEL[m.causeTag] : '원인 미지정'} · {m.completed ? '복습 완료' : `다음 복습 ${m.dueAt ? new Date(m.dueAt).toLocaleDateString('ko-KR') : '-'}`}</span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section className="min-w-0 flex-1 overflow-auto p-4" aria-label="오답 상세">
        {creating && (
          <div className="mb-4 space-y-2 rounded-lg border border-[var(--sh-border)] bg-[var(--sh-surface)] p-3">
            <h2 className="text-sm font-semibold">새 오답</h2>
            <div className="grid grid-cols-2 gap-2">
              <Label>과목<select value={form.courseId} onChange={(e) => setForm({ ...form, courseId: e.target.value })} className="mt-1 h-9 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-sm">
                <option value="">과목 없음</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select></Label>
              <Label>출처<select value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} className="mt-1 h-9 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-sm">
                <option value="exam">시험</option><option value="task">과제</option><option value="other">기타</option>
              </select></Label>
            </div>
            <Label>문제 내용<textarea value={form.problemMd} onChange={(e) => setForm({ ...form, problemMd: e.target.value })} className="mt-1 min-h-16 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] p-2 text-sm" /></Label>
            <div className="grid grid-cols-2 gap-2">
              <Label>내 답<textarea value={form.userAnswerMd} onChange={(e) => setForm({ ...form, userAnswerMd: e.target.value })} className="mt-1 min-h-14 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] p-2 text-sm" /></Label>
              <Label>정답·풀이<textarea value={form.correctAnswerMd} onChange={(e) => setForm({ ...form, correctAnswerMd: e.target.value })} className="mt-1 min-h-14 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] p-2 text-sm" /></Label>
            </div>
            <Label>원인 태그<select value={form.causeTag} onChange={(e) => setForm({ ...form, causeTag: e.target.value })} className="mt-1 h-9 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-sm">
              <option value="">선택 안 함</option>{Object.entries(CAUSE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></Label>
            <div className="flex gap-2"><Button size="sm" onClick={() => void create()}>저장</Button><Button size="sm" variant="outline" onClick={() => setCreating(false)}>취소</Button></div>
          </div>
        )}
        {!selected ? <p className="text-sm text-[var(--sh-text-faint)]">오답을 선택하면 내용과 복습 일정이 표시됩니다.</p> : (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <h2 className="min-w-0 flex-1 text-sm font-semibold">오답 상세</h2>
              <Button size="xs" variant="outline" onClick={() => void api?.reviewMistake(selected.id).then(reload)}><Check className="size-3" />복습 완료</Button>
              <Button size="xs" variant="outline" onClick={() => void api?.reviewMistake(selected.id, true).then(reload)}><RotateCcw className="size-3" />다시 틀림</Button>
              <Button size="xs" variant="ghost" aria-label="오답 삭제" onClick={() => void api?.deleteMistake(selected.id).then(() => { setSelectedId(null); return reload(); })}><Trash2 className="size-3" /></Button>
            </div>
            <p className="text-xs text-[var(--sh-text-muted)]">다음 복습: {selected.dueAt ? new Date(selected.dueAt).toLocaleDateString('ko-KR') : '-'} · 다시 틀림 {selected.wrongAgainCount}회 · 완료 {selected.completed ? '예' : '아니오'}</p>
            <div className="rounded-lg border border-[var(--sh-border)] bg-[var(--sh-surface)] p-3 text-sm">{renderMarkdown(selected.problemMd)}</div>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div className="rounded-lg border border-[var(--sh-border)] p-3"><p className="text-xs text-[var(--sh-text-faint)]">내 답</p>{renderMarkdown(selected.userAnswerMd ?? '')}</div>
              <div className="rounded-lg border border-[var(--sh-border)] p-3"><p className="text-xs text-[var(--sh-text-faint)]">정답·풀이</p>{renderMarkdown(selected.correctAnswerMd ?? '')}</div>
            </div>
            <div>
              <div className="flex items-center gap-2"><h3 className="text-sm font-semibold">이미지 첨부 (최대 5MB)</h3>
                <Button size="icon-xs" variant="outline" aria-label="이미지 추가" onClick={() => imageInput.current?.click()}><ImageIcon className="size-3" /></Button>
                <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => void addImage(e)} />
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {thumbs.map((t) => <div key={t.id} className="relative">
                  <img src={t.url} alt="오답 첨부 이미지" className="h-24 rounded-md border border-[var(--sh-border)] object-cover" />
                  <button type="button" aria-label="이미지 삭제" onClick={() => void api?.removeMistakeImage(t.id).then(reload)} className="absolute right-0 top-0 rounded bg-[var(--sh-danger)] p-0.5 text-white"><Trash2 className="size-3" /></button>
                </div>)}
                {thumbs.length === 0 && <p className="text-xs text-[var(--sh-text-faint)]">첨부된 이미지가 없습니다.</p>}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function LinksPanel({ onNavigate }: { onNavigate?: (route: 'tasks' | 'exams') => void }) {
  const api = window.studyhub?.learn;
  const [courses, setCourses] = useState<Course[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [tasks, setTasks] = useState<{ id: string; title: string }[]>([]);
  const [exams, setExams] = useState<{ id: string; title: string }[]>([]);
  const [mistakes, setMistakes] = useState<Mistake[]>([]);
  const [from, setFrom] = useState({ kind: 'note' as EntityKind, id: '' });
  const [to, setTo] = useState({ kind: 'task' as EntityKind, id: '' });
  const [links, setLinks] = useState<EntityLink[]>([]);
  const [progress, setProgress] = useState<CourseProgress | null>(null);
  const [progressCourse, setProgressCourse] = useState('');
  const [error, setError] = useState('');

  const options = (kind: EntityKind) => {
    if (kind === 'note') return notes.map((n) => ({ id: n.id, label: n.title || '제목 없음' }));
    if (kind === 'task') return tasks.map((t) => ({ id: t.id, label: t.title }));
    if (kind === 'exam') return exams.map((e) => ({ id: e.id, label: e.title }));
    if (kind === 'course') return courses.map((c) => ({ id: c.id, label: c.name }));
    if (kind === 'mistake') return mistakes.map((m) => ({ id: m.id, label: m.problemMd.slice(0, 30) }));
    return [];
  };

  const reloadLinks = useCallback(async () => {
    if (!api || !from.id) return;
    try {
      const result = await api.listLinks(from.kind, from.id);
      setLinks(result.items);
    } catch (e) { setError(errorMessage(e)); }
  }, [api, from]);

  useEffect(() => {
    if (!api) return;
    void Promise.all([
      api.listCourses(), api.listNotes(), api.listTasks(), api.listExams(), api.listMistakes(),
    ]).then(([cs, ns, ts, es, ms]) => {
      setCourses(cs.items); setNotes(ns.items);
      setTasks(ts.items.map((t) => ({ id: t.id, title: t.title })));
      setExams(es.items.map((e) => ({ id: e.id, title: e.title })));
      setMistakes(ms.items);
      setFrom((f) => f.id ? f : { ...f, id: ns.items[0]?.id ?? '' });
      setProgressCourse((c) => c || cs.items[0]?.id || '');
    }).catch((e) => setError(errorMessage(e)));
  }, [api]);

  useEffect(() => {
    void (async () => { await reloadLinks(); })();
  }, [reloadLinks]);
  useEffect(() => {
    if (!api || !progressCourse) return;
    void api.getCourseProgress(progressCourse).then(setProgress).catch((e) => setError(errorMessage(e)));
  }, [api, progressCourse]);

  return (
    <div className="h-full overflow-auto p-4 text-sm">
      {error && <p role="alert" className="mb-2 text-xs text-[var(--sh-danger-text)]">{error}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-labelledby="link-title" className="rounded-xl border border-[var(--sh-border)] bg-[var(--sh-surface)] p-4">
          <h2 id="link-title" className="font-semibold">엔티티 연결</h2>
          <p className="mt-1 text-xs text-[var(--sh-text-muted)]">노트·오답·할 일·시험·과목·인덱스 문서를 서로 연결합니다. 연결된 항목은 양방향 목록에 표시됩니다.</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Label>출처 종류<select value={from.kind} onChange={(e) => setFrom({ kind: e.target.value as EntityKind, id: '' })} className="mt-1 h-9 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2">
              {(Object.keys(KIND_LABEL) as EntityKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select></Label>
            <Label>출처 항목<select value={from.id} onChange={(e) => setFrom({ ...from, id: e.target.value })} className="mt-1 h-9 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2">
              <option value="">선택</option>{options(from.kind).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select></Label>
            <Label>대상 종류<select value={to.kind} onChange={(e) => setTo({ kind: e.target.value as EntityKind, id: '' })} className="mt-1 h-9 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2">
              {(Object.keys(KIND_LABEL) as EntityKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select></Label>
            <Label>대상 항목{to.kind === 'document'
              ? <Input value={to.id} onChange={(e) => setTo({ ...to, id: e.target.value })} placeholder="인덱스 파일 id" className="mt-1" />
              : <select value={to.id} onChange={(e) => setTo({ ...to, id: e.target.value })} className="mt-1 h-9 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2">
                  <option value="">선택</option>{options(to.kind).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                </select>}
            </Label>
          </div>
          <Button size="sm" className="mt-3" disabled={!from.id || !to.id} onClick={() => void api?.addLink({ fromKind: from.kind, fromId: from.id, toKind: to.kind, toId: to.id }).then(() => reloadLinks()).catch((e) => setError(errorMessage(e)))}>연결 추가</Button>
          <ul className="mt-3 space-y-1" aria-label="연결 목록">
            {links.length === 0 && <li className="text-xs text-[var(--sh-text-faint)]">연결된 항목이 없습니다.</li>}
            {links.map((link) => (
              <li key={link.id} className="flex items-center gap-2 rounded-md border border-[var(--sh-border)] px-2 py-1.5 text-xs">
                <Link2 className="size-3" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{KIND_LABEL[link.fromKind]} → {KIND_LABEL[link.toKind]} ({link.toId.slice(0, 8)})</span>
                <button type="button" aria-label="연결 해제" onClick={() => void api?.removeLink(link.id).then(() => reloadLinks())}><Trash2 className="size-3" /></button>
              </li>
            ))}
          </ul>
          {(onNavigate) && <div className="mt-3 flex gap-2"><Button size="xs" variant="ghost" onClick={() => onNavigate('tasks')}>할 일 화면</Button><Button size="xs" variant="ghost" onClick={() => onNavigate('exams')}>시험 화면</Button></div>}
        </section>

        <section aria-labelledby="progress-title" className="rounded-xl border border-[var(--sh-border)] bg-[var(--sh-surface)] p-4">
          <h2 id="progress-title" className="font-semibold">과목 진도</h2>
          <p className="mt-1 text-xs text-[var(--sh-text-muted)]">저장된 강의·자료·할 일·시험 준비·오답 데이터에서만 계산합니다.</p>
          <select aria-label="진도 과목" value={progressCourse} onChange={(e) => setProgressCourse(e.target.value)} className="mt-3 h-9 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-sm">
            <option value="">과목 선택</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {progress && (
            <dl className="mt-3 space-y-2 text-xs">
              {([
                ['강의 자료 연결', progress.lecturesWithMaterials, progress.lecturesTotal],
                ['할 일 완료', progress.tasksDone, progress.tasksTotal],
                ['시험 준비 항목', progress.examPrepDone, progress.examPrepTotal],
                ['오답 복습 완료', progress.mistakesDone, progress.mistakesTotal],
              ] as const).map(([label, done, total]) => (
                <div key={label}>
                  <dt className="flex justify-between"><span>{label}</span><span>{done}/{total}</span></dt>
                  <dd className="mt-1 h-1.5 overflow-hidden rounded bg-[var(--sh-surface-2)]">
                    <div className="h-full bg-[var(--sh-accent-solid)]" style={{ width: `${total ? Math.round(done / total * 100) : 0}%` }} role="progressbar" aria-label={label} aria-valuenow={done} aria-valuemin={0} aria-valuemax={total} />
                  </dd>
                </div>
              ))}
              <p className="text-[var(--sh-text-faint)]">시험 {progress.examsTotal}개 · 과목 데이터가 없으면 0으로 표시됩니다.</p>
            </dl>
          )}
        </section>
      </div>
    </div>
  );
}
