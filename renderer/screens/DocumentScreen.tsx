import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Printer,
  ScanText,
  Star,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Strings } from '@/lib/strings';
import { PdfViewer } from '@/components/PdfViewer';
import { findHighlightRanges } from '@/lib/search-highlight';
import { formatBytes } from '@/lib/search-format';
import { cn } from '@/lib/utils';
import type {
  BookmarkEntryPayload,
  OcrStatusPayload,
  RecentDocumentEntry,
  ViewerFileIdentity,
  ViewerOpenResponse,
  ViewerSection,
} from '../../shared/ipc';
import './DocumentScreen.css';

/** 뷰어/OCR 대상 이미지 확장자 (main/documents/viewer.ts의 SUPPORTED_IMAGE_EXTS와 동일 집합 유지) */
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.tiff', '.tif']);
const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.webp': 'image/webp',
  '.tiff': 'image/tiff',
  '.tif': 'image/tiff',
};
/** 인라인 미리보기 최대 바이트 — 이보다 큰 이미지는 미리보기를 생략하고 OCR 버튼만 제공한다 */
const IMAGE_PREVIEW_MAX_BYTES = 16 * 1024 * 1024;
/** readRange 호출당 최대 바이트 (main/documents/viewer.ts의 MAX_RANGE_BYTES와 동일) */
const READ_RANGE_CHUNK = 1024 * 1024;

type OpenDocumentEvent = {
  fileId: number;
  ordinal?: number;
  sectionId?: number;
  query?: string;
  expected?: ViewerFileIdentity;
};

type OpenOptions = {
  ordinal?: number;
  sectionId?: number;
  query?: string;
  expected?: ViewerFileIdentity;
};

type SectionRequest = {
  offset: number;
  /** 검색 결과의 안정적인 앵커. ordinal보다 우선한다. */
  anchorId: number | null;
  /** 최근 문서처럼 sectionId가 없는 경우 ordinal로 페이지를 찾는다. */
  anchorOrdinal: number | null;
};

function HighlightedText({ text, query }: { text: string; query: string }) {
  const ranges = useMemo(() => findHighlightRanges(text, query), [text, query]);
  if (ranges.length === 0) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start > cursor) parts.push(text.slice(cursor, range.start));
    parts.push(
      <mark key={`${range.start}-${range.end}`} className="rounded-[2px] bg-[color-mix(in_srgb,var(--sh-accent)_35%,transparent)] px-0 text-inherit">
        {text.slice(range.start, range.end)}
      </mark>,
    );
    cursor = range.end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

function statusMessage(status: ViewerOpenResponse['status']): string | null {
  switch (status) {
    case 'encrypted':
      return Strings.documentViewer.encrypted;
    case 'scanned':
      return Strings.documentViewer.scanned;
    case 'corrupt':
      return Strings.documentViewer.corrupt;
    case 'online-only':
      return Strings.documentViewer.onlineOnly;
    case 'missing':
      return Strings.documentViewer.missing;
    case 'unsupported':
      return Strings.documentViewer.unsupported;
    default:
      return null;
  }
}

export function DocumentScreen() {
  const [info, setInfo] = useState<ViewerOpenResponse | null>(null);
  const [initialPage, setInitialPage] = useState(1);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<RecentDocumentEntry[]>([]);
  const [sections, setSections] = useState<ViewerSection[]>([]);
  const [totalSections, setTotalSections] = useState(0);
  const [offset, setOffset] = useState(0);
  const [selectedSectionId, setSelectedSectionId] = useState<number | null>(null);
  const [sectionRequest, setSectionRequest] = useState<SectionRequest>({ offset: 0, anchorId: null, anchorOrdinal: null });
  const [sectionsLoading, setSectionsLoading] = useState(false);
  const [sectionError, setSectionError] = useState<string | null>(null);
  const [favorited, setFavorited] = useState(false);
  // GOAL-4-3: OCR / 태그 / 북마크 / 이미지 미리보기
  // 태그/북마크/이미지 미리보기는 "어떤 파일에 대한 것인지" 키를 함께 저장해
  // effect 안에서의 동기 setState 없이 렌더링 시점에 파생한다 (react-hooks/set-state-in-effect 회피).
  const [ocrStatus, setOcrStatus] = useState<OcrStatusPayload | null>(null);
  const [tagState, setTagState] = useState<{ fileId: number; tags: string[] } | null>(null);
  const [tagInput, setTagInput] = useState('');
  const [bookmarkState, setBookmarkState] = useState<{ fileId: number; items: BookmarkEntryPayload[] } | null>(null);
  const [imagePreview, setImagePreview] = useState<{ key: string; url: string | null; error: string | null } | null>(null);

  const openSeq = useRef(0);
  const sectionSeq = useRef(0);
  const infoRef = useRef<ViewerOpenResponse | null>(null);
  const ordinalRef = useRef(1);
  // 렌더링에서 ref를 직접 읽지 않기 위해 현재 위치는 state로도 추적한다
  const [currentOrdinal, setCurrentOrdinal] = useState(1);
  const previewRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refreshRecent = useCallback(async () => {
    try {
      const list = await window.studyhub?.document.recent();
      if (list) setRecent(list);
    } catch {
      // 최근 문서는 부가 정보이므로 실패해도 현재 문서를 막지 않는다.
    }
  }, []);

  const refreshFavorite = useCallback(async (fileId: number, seq: number) => {
    try {
      const favorites = await window.studyhub?.search.favoritesList();
      if (favorites && seq === openSeq.current) {
        setFavorited(favorites.files.some((file) => file.fileId === fileId));
      }
    } catch {
      // 즐겨찾기 조회 실패는 무시한다.
    }
  }, []);

  const finishOpen = useCallback(
    (opened: ViewerOpenResponse, options: OpenOptions) => {
      const previous = infoRef.current;
      const previousOrdinal = ordinalRef.current;
      const targetOrdinal = Math.max(1, options.ordinal ?? 1);
      infoRef.current = opened;
      setInfo(opened);
      setInitialPage(targetOrdinal);
      ordinalRef.current = targetOrdinal;
      setCurrentOrdinal(targetOrdinal);
      setQuery(options.query ?? '');
      setSections([]);
      setTotalSections(0);
      setOffset(0);
      setSectionError(null);
      setSectionsLoading(false);
      setSelectedSectionId(options.sectionId ?? null);
      setSectionRequest({
        offset: options.sectionId === undefined ? Math.floor((targetOrdinal - 1) / 100) * 100 : 0,
        anchorId: options.sectionId ?? null,
        anchorOrdinal: options.sectionId === undefined ? targetOrdinal : null,
      });
      setFavorited(false);
      if (previous) {
        void window.studyhub?.document.close(previous.fileId, previousOrdinal).catch(() => undefined);
      }
      void refreshRecent();
      if (opened.status === 'ok') void refreshFavorite(opened.fileId, openSeq.current);
    },
    [refreshFavorite, refreshRecent],
  );

  const openWith = useCallback(
    async (open: () => Promise<ViewerOpenResponse>, options: OpenOptions = {}) => {
      const seq = ++openSeq.current;
      setLoading(true);
      setError(null);
      try {
        const bridge = window.studyhub?.document;
        if (!bridge) throw new Error(Strings.documentViewer.bridgeError);
        const opened = await open();
        if (seq !== openSeq.current) {
          // 더 새로운 열기 요청이 이겼다면 이 요청이 획득한 인증 참조를 반납한다.
          await bridge.close(opened.fileId).catch(() => undefined);
          return null;
        }
        finishOpen(opened, options);
        return opened;
      } catch (cause) {
        if (seq === openSeq.current) {
          const message = cause instanceof Error ? cause.message : String(cause);
          setError(message);
          toast.error(message);
        }
        return null;
      } finally {
        if (seq === openSeq.current) setLoading(false);
      }
    },
    [finishOpen],
  );

  const openFile = useCallback(
    (fileId: number, options: OpenOptions = {}) =>
      openWith(() => {
        const bridge = window.studyhub?.document;
        if (!bridge) throw new Error(Strings.documentViewer.bridgeError);
        return bridge.open(fileId, options.expected);
      }, options),
    [openWith],
  );

  const openDropped = useCallback(
    (file: File) =>
      openWith(() => {
        const bridge = window.studyhub?.document;
        if (!bridge) throw new Error(Strings.documentViewer.bridgeError);
        return bridge.openDroppedFile(file);
      }),
    [openWith],
  );

  const closeDocument = useCallback(async () => {
    openSeq.current += 1;
    sectionSeq.current += 1;
    const current = infoRef.current;
    infoRef.current = null;
    setInfo(null);
    setSections([]);
    setTotalSections(0);
    setSectionRequest({ offset: 0, anchorId: null, anchorOrdinal: null });
    setSelectedSectionId(null);
    setSectionError(null);
    if (current) await window.studyhub?.document.close(current.fileId, ordinalRef.current).catch(() => undefined);
    await refreshRecent();
  }, [refreshRecent]);

  useEffect(() => {
    queueMicrotask(() => {
      void refreshRecent();
    });
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<OpenDocumentEvent>).detail;
      if (!detail || !Number.isSafeInteger(detail.fileId) || detail.fileId < 1) return;
      void openFile(detail.fileId, detail);
    };
    window.addEventListener('studyhub:open-document', onOpen);
    return () => window.removeEventListener('studyhub:open-document', onOpen);
  }, [openFile, refreshRecent]);

  // 컴포넌트가 사라질 때(탭 닫기/분할 해제) 인증 참조와 마지막 위치를 반납한다.
  useEffect(() => {
    return () => {
      openSeq.current += 1;
      sectionSeq.current += 1;
      const current = infoRef.current;
      infoRef.current = null;
      if (current) void window.studyhub?.document.close(current.fileId, ordinalRef.current).catch(() => undefined);
    };
  }, []);

  // ---------- OCR / 태그 / 북마크 / 이미지 미리보기 (GOAL-4-3) ----------
  const fileId = info?.fileId ?? null;
  const isImage = Boolean(info && IMAGE_EXTS.has(info.ext));
  const isOcrCapable = Boolean(info && (info.ext === '.pdf' || IMAGE_EXTS.has(info.ext)));
  const ocrForThisFile = info && ocrStatus?.activeFileId === info.fileId ? ocrStatus : null;
  // 키가 현재 파일과 다르면 이전 파일의 데이터를 보여주지 않는다 (effect 동기 setState 회피).
  // useMemo로 감싸 배열 identity를 안정시켜 useCallback 의존성 경고를 피한다.
  const tags = useMemo(() => (tagState && tagState.fileId === fileId ? tagState.tags : []), [tagState, fileId]);
  const bookmarks = useMemo(
    () => (bookmarkState && bookmarkState.fileId === fileId ? bookmarkState.items : []),
    [bookmarkState, fileId],
  );
  const imageKey = info && isImage ? `${info.fileId}:${info.size}` : null;
  const activeImage = imagePreview && imagePreview.key === imageKey ? imagePreview : null;
  const imageUrl = activeImage?.url ?? null;
  const imageError = activeImage?.error ?? null;
  const bookmarkedHere = bookmarks.some((b) => b.ordinal === Math.max(1, currentOrdinal));

  const onOcrRun = useCallback(async () => {
    if (!info) return;
    try {
      const res = await window.studyhub?.document.ocrRun(info.fileId);
      if (res && !res.queued && res.reason) toast.error(res.reason);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : Strings.documentViewer.ocrRunFailed);
    }
  }, [info]);

  const onOcrCancel = useCallback(() => {
    void window.studyhub?.document.ocrCancel().catch(() => undefined);
  }, []);

  const onAddTag = useCallback(async () => {
    if (!info) return;
    const value = tagInput.trim();
    if (!value) return;
    try {
      const res = await window.studyhub?.document.tagAdd(info.fileId, value);
      if (res) {
        setTagState({ fileId: info.fileId, tags: res.tags });
        setTagInput('');
      }
    } catch {
      toast.error(Strings.documentViewer.tagAddFailed);
    }
  }, [info, tagInput]);

  const onRemoveTag = useCallback(
    async (tag: string) => {
      if (!info) return;
      try {
        const res = await window.studyhub?.document.tagRemove(info.fileId, tag);
        if (res) setTagState({ fileId: info.fileId, tags: res.tags });
      } catch {
        toast.error(Strings.documentViewer.tagAddFailed);
      }
    },
    [info],
  );

  const toggleBookmark = useCallback(async () => {
    if (!info) return;
    const ordinal = Math.max(1, currentOrdinal);
    try {
      const exists = bookmarks.some((b) => b.ordinal === ordinal);
      const res = exists
        ? await window.studyhub?.document.bookmarkRemove(info.fileId, ordinal)
        : await window.studyhub?.document.bookmarkAdd(info.fileId, ordinal, Strings.documentViewer.bookmarkPage(ordinal));
      if (res) setBookmarkState({ fileId: info.fileId, items: res.items });
    } catch {
      toast.error(Strings.documentViewer.bookmarkFailed);
    }
  }, [info, bookmarks, currentOrdinal]);

  const onOpenBookmark = useCallback(
    (ordinal: number) => {
      if (!info) return;
      void openFile(info.fileId, { ordinal });
    },
    [info, openFile],
  );

  // OCR 진행 상태 구독 + 초기 상태 로드
  useEffect(() => {
    const bridge = window.studyhub?.document;
    if (!bridge) return;
    let alive = true;
    void bridge
      .ocrStatus()
      .then((status) => {
        if (alive) setOcrStatus(status);
      })
      .catch(() => undefined);
    const unsubscribe = bridge.onOcrProgress((status) => {
      if (alive) setOcrStatus(status);
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  // 열린 파일이 바뀌면 태그/북마크를 다시 불러온다 (setState는 비동기 콜백에서만)
  useEffect(() => {
    if (fileId === null) return;
    const bridge = window.studyhub?.document;
    if (!bridge) return;
    let alive = true;
    void bridge
      .tagsList(fileId)
      .then((res) => {
        if (alive) setTagState({ fileId, tags: res.tags });
      })
      .catch(() => undefined);
    void bridge
      .bookmarksList(fileId)
      .then((res) => {
        if (alive) setBookmarkState({ fileId, items: res.items });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [fileId]);

  // 이미지 미리보기 바이트 로드 (1MB 청크, 상한 준수). 결과는 키 기반 상태에 저장해 파생값으로 쓴다.
  useEffect(() => {
    if (!info || !isImage || info.size > IMAGE_PREVIEW_MAX_BYTES) return;
    const bridge = window.studyhub?.document;
    if (!bridge) return;
    const key = `${info.fileId}:${info.size}`;
    let alive = true;
    let objectUrl: string | null = null;
    void (async () => {
      try {
        const chunks: Uint8Array[] = [];
        let start = 0;
        while (start < info.size) {
          const end = Math.min(start + READ_RANGE_CHUNK, info.size);
          const bytes = await bridge.readRange({ fileId: info.fileId, start, end });
          if (!alive) return;
          chunks.push(bytes);
          start = end;
        }
        if (!alive) return;
        const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
        const merged = new Uint8Array(total);
        let cursor = 0;
        for (const chunk of chunks) {
          merged.set(chunk, cursor);
          cursor += chunk.byteLength;
        }
        objectUrl = URL.createObjectURL(new Blob([merged], { type: IMAGE_MIME[info.ext] ?? 'application/octet-stream' }));
        if (alive) setImagePreview({ key, url: objectUrl, error: null });
      } catch {
        if (alive) setImagePreview({ key, url: null, error: Strings.documentViewer.readFailed });
      }
    })();
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [info, isImage]);

  // Ctrl+B: 현재 위치 북마크 토글
  useEffect(() => {
    if (!info) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && (event.key === 'b' || event.key === 'B')) {
        event.preventDefault();
        void toggleBookmark();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [info, toggleBookmark]);

  // 이 파일의 OCR이 완료되면 뷰어를 다시 열어 scanned → ok 전환 (무한 루프 방지: status 가드)
  const reopenedRef = useRef<string>('');
  useEffect(() => {
    if (!info || !ocrStatus || info.status !== 'scanned') return;
    const key = `${info.fileId}:${ocrStatus.done}`;
    if (ocrStatus.done > 0 && reopenedRef.current !== key) {
      reopenedRef.current = key;
      void openFile(info.fileId, { ordinal: ordinalRef.current });
    }
  }, [ocrStatus, info, openFile]);

  // PDF가 아닌 문서의 섹션(페이지/슬라이드/행) 목록. sectionId 앵커를 우선 사용한다.
  useEffect(() => {
    if (!info || info.status !== 'ok' || info.ext === '.pdf') return undefined;
    const seq = ++sectionSeq.current;
    const request = sectionRequest;
    void (async () => {
      setSectionsLoading(true);
      setSectionError(null);
      try {
        const bridge = window.studyhub?.document;
        if (!bridge) throw new Error(Strings.documentViewer.bridgeError);
        const response = await bridge.sections({
          fileId: info.fileId,
          offset: request.anchorId === null ? request.offset : 0,
          limit: 100,
          ...(request.anchorId !== null ? { sectionId: request.anchorId } : {}),
        });
        if (seq !== sectionSeq.current) return;
        setSections(response.items);
        setTotalSections(response.totalCount);
        setOffset(response.offset);
        const target =
          (request.anchorId !== null ? response.items.find((section) => section.id === request.anchorId) : undefined) ??
          (request.anchorOrdinal !== null ? response.items.find((section) => section.ordinal === request.anchorOrdinal) : undefined) ??
          response.items[0] ??
          null;
        setSelectedSectionId(target?.id ?? null);
        if (target) {
          ordinalRef.current = target.ordinal;
          setCurrentOrdinal(target.ordinal);
        }
      } catch (cause) {
        if (seq !== sectionSeq.current) return;
        setSections([]);
        setTotalSections(0);
        setSectionError(cause instanceof Error ? cause.message : Strings.documentViewer.sectionsFailed);
      } finally {
        if (seq === sectionSeq.current) setSectionsLoading(false);
      }
    })();
    return () => {
      sectionSeq.current += 1;
    };
  }, [info, sectionRequest]);

  const selected = useMemo(
    () => sections.find((section) => section.id === selectedSectionId) ?? sections[0] ?? null,
    [sections, selectedSectionId],
  );

  // 섹션을 바꾸면 미리보기 처음부터 보여 준다.
  useEffect(() => {
    if (previewRef.current) previewRef.current.scrollTop = 0;
  }, [selected?.id]);

  const selectSection = (section: ViewerSection) => {
    setSelectedSectionId(section.id);
    ordinalRef.current = section.ordinal;
    setCurrentOrdinal(section.ordinal);
  };

  const goToSectionPage = (nextOffset: number) => {
    setSectionRequest({ offset: Math.max(0, nextOffset), anchorId: null, anchorOrdinal: null });
  };

  const onPdfPageChange = useCallback((pageNumber: number) => {
    ordinalRef.current = pageNumber;
    setCurrentOrdinal(pageNumber);
  }, []);

  const onDrop = (event: React.DragEvent) => {
    event.preventDefault();
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    void openDropped(file);
  };

  const onPickFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void openDropped(file);
  };

  const onToggleFavorite = async () => {
    if (!info) return;
    try {
      const api = window.studyhub?.search;
      if (!api) throw new Error(Strings.documentViewer.bridgeError);
      const response = await api.toggleFavorite({ kind: 'file', fileId: info.fileId });
      setFavorited(response.favorited);
    } catch {
      toast.error(Strings.documentViewer.favoriteFailed);
    }
  };

  const onPrint = async () => {
    if (!info) return;
    try {
      await window.studyhub?.document.print(info.fileId);
      toast.success(Strings.documentViewer.printStarted);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : Strings.documentViewer.printFailed);
    }
  };

  const onExternalOpen = async () => {
    if (!info) return;
    try {
      const response = await window.studyhub?.search.openFile(info.fileId);
      if (response && !response.ok) toast.error(response.reason ?? Strings.search.openFailed);
    } catch {
      toast.error(Strings.search.openFailed);
    }
  };

  if (!info) {
    return (
      <div
        className="studyhub-document-print-root flex h-full flex-col overflow-auto p-6"
        onDragOver={(event) => event.preventDefault()}
        onDrop={onDrop}
      >
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
          <div className="rounded-xl border border-dashed border-[var(--sh-border-strong)] bg-[var(--sh-surface)] p-6 text-center">
            <div className="mx-auto flex items-center justify-center size-12 rounded-xl bg-[var(--sh-surface-2)]">
              <Upload className="size-6 text-[var(--sh-text-faint)]" aria-hidden="true" />
            </div>
            <h1 className="mt-4 text-base font-semibold text-[var(--sh-text)]">{Strings.documentViewer.dropTitle}</h1>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--sh-text-muted)]">{Strings.documentViewer.dropDescription}</p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.pptx,.txt,.md,.csv"
              className="sr-only"
              aria-label={Strings.documentViewer.chooseFile}
              onChange={onPickFile}
            />
            <Button variant="outline" size="sm" className="mt-4" onClick={() => fileInputRef.current?.click()} disabled={loading}>
              <Upload className="mr-1 size-4" aria-hidden="true" />
              {Strings.documentViewer.chooseFile}
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-[var(--sh-danger)]">
              {error}
            </p>
          )}
          {loading && <p className="text-xs text-[var(--sh-text-muted)]">{Strings.documentViewer.loading}</p>}
          <section aria-label={Strings.documentViewer.recentTitle}>
            <h2 className="mb-2 text-xs font-semibold text-[var(--sh-text)]">{Strings.documentViewer.recentTitle}</h2>
            {recent.length === 0 ? (
              <p className="text-xs leading-relaxed text-[var(--sh-text-muted)]">{Strings.documentViewer.recentEmpty}</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {recent.map((entry) => (
                  <li key={entry.fileId}>
                    <Button
                      variant="outline"
                      className="h-auto w-full justify-start py-2"
                      onClick={() => void openFile(entry.fileId, { ordinal: entry.ordinal })}
                      disabled={loading}
                    >
                      <FileText className="size-4 shrink-0 text-[var(--sh-text-faint)]" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate text-left">{entry.name}</span>
                      <span className="ml-2 shrink-0 text-[11px] text-[var(--sh-text-faint)]">
                        {entry.ext}
                        {entry.ordinal > 1 ? ` · ${entry.ordinal.toLocaleString('ko-KR')}` : ''}
                      </span>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    );
  }

  const statusText = statusMessage(info.status);

  return (
    <div
      className="studyhub-document-print-root flex h-full min-h-0 flex-col"
      data-open-document="true"
      onDragOver={(event) => event.preventDefault()}
      onDrop={onDrop}
    >
      <header className="flex flex-wrap items-center gap-2 border-b border-[var(--sh-border)] bg-[var(--sh-surface)]/50 px-4 py-2.5">
        <Button variant="ghost" size="icon-sm" onClick={() => void closeDocument()} aria-label={Strings.documentViewer.closeDocument} title={Strings.documentViewer.closeDocument}>
          <ArrowLeft className="size-4" aria-hidden="true" />
        </Button>
        <div className="flex shrink-0 items-center justify-center size-8 rounded-lg bg-[var(--sh-surface-2)]">
          <FileText className="size-4 text-[var(--sh-text-faint)]" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[13px] font-semibold text-[var(--sh-text)]">{info.name}</h1>
          <p className="text-[11px] text-[var(--sh-text-muted)]">
            {info.ext} · {formatBytes(info.size)}
            {info.numPages ? ` · ${info.numPages.toLocaleString('ko-KR')}페이지` : ''}
          </p>
        </div>
        {info.status === 'ok' && (
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void onToggleFavorite()}
              aria-label={favorited ? Strings.search.removeFavorite : Strings.search.addFavorite}
              aria-pressed={favorited}
              title={favorited ? Strings.search.removeFavorite : Strings.search.addFavorite}
            >
              <Star className={cn('size-4', favorited && 'fill-current text-[var(--sh-warn)]')} aria-hidden="true" />
            </Button>
            <Button variant="outline" size="sm" onClick={() => void onPrint()}>
              <Printer className="size-3.5" aria-hidden="true" />
              {Strings.documentViewer.print}
            </Button>
          </>
        )}
        {isOcrCapable && (
          ocrForThisFile && ocrForThisFile.running > 0 ? (
            <Button variant="outline" size="sm" onClick={onOcrCancel} title={Strings.documentViewer.ocrCancel} className="text-[var(--sh-warn)]">
              <X className="size-3.5" aria-hidden="true" />
              {Strings.documentViewer.ocrCancel}
            </Button>
          ) : (
            <Button variant="outline" size="sm" onClick={() => void onOcrRun()} title={Strings.documentViewer.ocrRun}>
              <ScanText className="size-3.5" aria-hidden="true" />
              {Strings.documentViewer.ocrRun}
            </Button>
          )
        )}
        {(info.status === 'ok' || info.status === 'scanned') && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void toggleBookmark()}
            aria-label={Strings.documentViewer.bookmarkAdd}
            aria-pressed={bookmarkedHere}
            title={Strings.documentViewer.bookmarkAdd}
          >
            <Bookmark className={cn('size-4', bookmarkedHere && 'fill-current text-[var(--sh-accent)]')} aria-hidden="true" />
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={() => void onExternalOpen()}>
          <ExternalLink className="size-3.5" aria-hidden="true" />
          {Strings.documentViewer.externalOpen}
        </Button>
      </header>

      {/* 태그/북마크 메타데이터 바 (GOAL-4-3) - 개선된 그룹화 */}
      {(info.status === 'ok' || info.status === 'scanned') && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--sh-border)] bg-[var(--sh-surface)]/30 px-4 py-2">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-medium uppercase tracking-wide text-[var(--sh-text-faint)]">{Strings.documentViewer.tagsLabel}</span>
            {tags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--sh-surface-2)] px-2 py-0.5 text-[11px] text-[var(--sh-text)]"
              >
                {tag}
                <button
                  type="button"
                  onClick={() => void onRemoveTag(tag)}
                  aria-label={`${tag} ${Strings.documentViewer.tagRemove}`}
                  className="text-[var(--sh-text-faint)] outline-none hover:text-[var(--sh-danger)] focus-visible:ring-2 focus-visible:ring-[var(--sh-focus)]"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </span>
            ))}
            <Input
              value={tagInput}
              onChange={(event) => setTagInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void onAddTag();
                }
              }}
              placeholder={Strings.documentViewer.tagPlaceholder}
              aria-label={Strings.documentViewer.tagsLabel}
              maxLength={30}
              spellCheck={false}
              className="h-6 w-32 text-[11px] focus-visible:ring-1 focus-visible:ring-[var(--sh-border-strong)] focus-visible:border-[var(--sh-border-strong)]"
            />
          </div>

          {bookmarks.length > 0 && (
            <div className="flex items-center gap-1.5 border-l border-[var(--sh-border)] pl-3">
              <span className="text-[10px] font-medium uppercase tracking-wide text-[var(--sh-text-faint)]">{Strings.documentViewer.bookmarksLabel}</span>
              {bookmarks.map((bookmark) => (
                <button
                  key={bookmark.ordinal}
                  type="button"
                  onClick={() => onOpenBookmark(bookmark.ordinal)}
                  title={Strings.documentViewer.bookmarkPage(bookmark.ordinal)}
                  className="rounded-md bg-[var(--sh-surface-2)] px-2 py-0.5 text-[11px] text-[var(--sh-accent)] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[var(--sh-focus)]"
                >
                  {bookmark.label || Strings.documentViewer.bookmarkPage(bookmark.ordinal)}
                </button>
              ))}
            </div>
          )}

          {ocrForThisFile && ocrForThisFile.progress && ocrForThisFile.progress.pagesTotal > 0 && (
            <div className="ml-auto flex items-center gap-2">
              <div className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--sh-surface-2)]">
                <div
                  className="h-full rounded-full bg-[var(--sh-accent-solid)] transition-all duration-300"
                  style={{ width: `${Math.round((ocrForThisFile.progress.pagesDone / ocrForThisFile.progress.pagesTotal) * 100)}%` }}
                />
              </div>
              <span className="text-[11px] text-[var(--sh-text-muted)]" role="status" aria-live="polite">
                {Strings.documentViewer.ocrProgress(ocrForThisFile.progress.pagesDone, ocrForThisFile.progress.pagesTotal)}
              </span>
            </div>
          )}
        </div>
      )}

      {statusText !== null ? (
        <div className="flex flex-1 items-center justify-center p-8 text-center">
          <div role="alert" className="max-w-md text-sm leading-relaxed text-[var(--sh-text-muted)]">
            {statusText}
          </div>
        </div>
      ) : info.ext === '.pdf' ? (
        <PdfViewer
          key={`${info.fileId}-${info.size}-${initialPage}`}
          fileId={info.fileId}
          size={info.size}
          initialPage={initialPage}
          query={query}
          onPageChange={onPdfPageChange}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <aside className="flex max-h-64 w-full shrink-0 flex-col border-b border-[var(--sh-border)] md:max-h-none md:w-64 md:border-b-0 md:border-r">
            <div className="flex items-center justify-between gap-1 border-b border-[var(--sh-border)] px-2 py-2">
              <Button variant="ghost" size="sm" onClick={() => goToSectionPage(offset - 100)} disabled={offset <= 0 || sectionsLoading} aria-label={Strings.documentViewer.previousSections}>
                <ArrowLeft className="size-4" aria-hidden="true" />
              </Button>
              <span className="text-[11px] text-[var(--sh-text-muted)]">
                {totalSections === 0 ? '0' : `${offset + 1}–${Math.min(offset + 100, totalSections)}`} / {totalSections.toLocaleString('ko-KR')}
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => goToSectionPage(offset + 100)}
                disabled={offset + 100 >= totalSections || sectionsLoading}
                aria-label={Strings.documentViewer.nextSections}
              >
                <ArrowRight className="size-4" aria-hidden="true" />
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto" role="listbox" aria-label={Strings.documentViewer.sectionsLabel}>
              {sectionsLoading && sections.length === 0 && (
                <p className="px-3 py-3 text-xs text-[var(--sh-text-muted)]">{Strings.documentViewer.loading}</p>
              )}
              {sections.map((section) => (
                <button
                  key={section.id}
                  type="button"
                  role="option"
                  aria-selected={section.id === selected?.id}
                  onClick={() => selectSection(section)}
                  className={cn(
                    'block w-full truncate border-b border-[var(--sh-border)] px-3 py-2 text-left text-xs outline-none hover:bg-[var(--sh-surface-2)] focus-visible:ring-2 focus-visible:ring-[var(--sh-focus)]',
                    section.id === selected?.id ? 'bg-[var(--sh-surface-2)] font-semibold text-[var(--sh-text)]' : 'text-[var(--sh-text-muted)]',
                  )}
                >
                  {section.label}
                </button>
              ))}
            </div>
          </aside>
          <div ref={previewRef} className="min-h-0 flex-1 overflow-auto p-5" tabIndex={0} aria-label={Strings.documentViewer.previewLabel}>
            {isImage && (
              <div className="mb-4 flex justify-center">
                {imageUrl ? (
                  <img
                    src={imageUrl}
                    alt={info.name}
                    aria-label={Strings.documentViewer.ocrImagePreview}
                    className="max-h-[60vh] max-w-full rounded-md border border-[var(--sh-border)] object-contain"
                  />
                ) : imageError ? (
                  <p role="alert" className="text-sm text-[var(--sh-danger)]">
                    {imageError}
                  </p>
                ) : info.size > IMAGE_PREVIEW_MAX_BYTES ? (
                  <p className="flex items-center gap-1 text-xs text-[var(--sh-text-muted)]">
                    <ImageIcon className="size-4" aria-hidden="true" />
                    {info.name}
                  </p>
                ) : (
                  <p className="text-xs text-[var(--sh-text-muted)]">{Strings.documentViewer.loading}</p>
                )}
              </div>
            )}
            {sectionError ? (
              <p role="alert" className="text-sm text-[var(--sh-danger)]">
                {sectionError}
              </p>
            ) : selected ? (
              <article className="mx-auto max-w-3xl">
                <h2 className="mb-3 text-xs font-semibold text-[var(--sh-accent)]">{selected.label}</h2>
                <div className="whitespace-pre-wrap break-words text-sm leading-7 text-[var(--sh-text)]">
                  <HighlightedText text={selected.text} query={query} />
                </div>
              </article>
            ) : (
              <p className="text-sm text-[var(--sh-text-muted)]">{sectionsLoading ? Strings.documentViewer.loading : Strings.documentViewer.noSections}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
