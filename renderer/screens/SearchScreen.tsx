/**
 * 통합 검색 화면 (GOAL-3-2).
 * 파일명/경로 검색(FTS5 trigram 또는 instr 폴백) + 필터/정렬/가상화 목록/메타데이터 패널.
 * - IME 조합 중에는 검색을 실행하지 않고, compositionEnd 후 디바운스(150ms)로 실행한다.
 * - 요청 순번(seq)으로 오래된 응답을 버린다 (out-of-order 방지).
 * - 빈 질의 상태에서는 최근 검색어/즐겨찾기를 보여 준다.
 * - 파일 내용은 읽지 않는다. 열기는 명시적 사용자 액션이며, 클라우드 자리표는 경고 후 진행.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type UIEvent,
} from 'react';
import {
  Search,
  X,
  Star,
  FileText,
  File,
  Image as ImageIcon,
  FolderOpen,
  Copy,
  FolderSearch,
  RotateCw,
  Trash2,
  Clock,
  AlertTriangle,
  Loader2,
  SearchX,
} from 'lucide-react';
import { Strings } from '@/lib/strings';
import { cn } from '@/lib/utils';
import { consumeQuickSearchPending } from '@/lib/quick-search';
import { toast } from 'sonner';
import {
  Input,
} from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@/components/ui/empty';

import { ContextMenu, type ContextMenuState, type ContextMenuItem } from '@/components/ContextMenu';
import { findHighlightRanges } from '@/lib/search-highlight';
import { formatBytes, formatModified, KIND_LABEL } from '@/lib/search-format';
import { useWorkspace } from '@/lib/workspace';
import type {
  DocumentSearchItem,
  FavoriteFileEntry,
  FavoritesResponse,
  SearchHistoryEntry,
  SearchKind,
  SearchPeriod,
  SearchResponse,
  SearchResultItem,
  SearchSort,
} from '../../shared/ipc';

const PAGE_SIZE = 30;
const ROW_HEIGHT = 72;
const OVERSCAN = 6;
const DEBOUNCE_MS = 150;
const EXT_RE = /^\.[a-z0-9]{1,10}$/i;
const VIEWER_EXTS = new Set(['.pdf', '.docx', '.pptx', '.txt', '.md', '.markdown', '.csv', '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.tiff', '.tif']);

type KindFilter = 'all' | SearchKind;
type FolderFilter = 'all' | string;
type SearchMode = 'name' | 'content';

function kindIcon(kind: SearchKind) {
  if (kind === 'document') return FileText;
  if (kind === 'image') return ImageIcon;
  return File;
}

function extIcon(ext: string | undefined | null) {
  const e = (ext ?? '').toLowerCase();
  if (e === '.pdf') return FileText;
  if (['.doc', '.docx'].includes(e)) return FileText;
  if (['.ppt', '.pptx'].includes(e)) return FileText;
  if (['.xls', '.xlsx', '.csv'].includes(e)) return FileText;
  if (['.txt', '.md', '.markdown'].includes(e)) return FileText;
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tiff'].includes(e)) return ImageIcon;
  return File;
}

function HighlightText({ text, query }: { text: string; query: string }) {
  const ranges = useMemo(() => findHighlightRanges(text, query), [text, query]);
  if (ranges.length === 0) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  ranges.forEach((range) => {
    if (range.start > cursor) parts.push(text.slice(cursor, range.start));
    parts.push(
      <mark
        key={`${range.start}-${range.end}`}
        className="rounded-[2px] bg-[color-mix(in_srgb,var(--sh-accent)_35%,transparent)] px-0 text-inherit"
      >
        {text.slice(range.start, range.end)}
      </mark>,
    );
    cursor = range.end;
  });
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

export function SearchScreen() {
  const { openRoute } = useWorkspace();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const [searchMode, setSearchMode] = useState<SearchMode>('name');
  const [rawQuery, setRawQuery] = useState('');
  const [composing, setComposing] = useState(false);
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [periodic, setPeriodic] = useState<SearchPeriod>('all');
  const [extInput, setExtInput] = useState('');
  const [sort, setSort] = useState<SearchSort>('relevance');
  const [folder, setFolder] = useState<FolderFilter>('all');
  /** 본문 검색 전용 태그 필터 ('all'이면 전체) */
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [allTags, setAllTags] = useState<{ tag: string; count: number }[]>([]);
  const [retryNonce, setRetryNonce] = useState(0);

  // 라우트 전환 전에 도착한 빠른 검색 표시도 마운트 시 1회 소비한다.
  const [quickActive, setQuickActive] = useState(() => consumeQuickSearchPending());
  const [roots, setRoots] = useState<{ id: string; displayName: string; path: string }[]>([]);
  const [items, setItems] = useState<SearchResultItem[]>([]);
  const [contentItems, setContentItems] = useState<DocumentSearchItem[]>([]);
  const [itemsRequestKey, setItemsRequestKey] = useState<string | null>(null);
  const [itemsQuery, setItemsQuery] = useState('');
  const [totalCount, setTotalCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [status, setStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const [history, setHistory] = useState<SearchHistoryEntry[]>([]);
  const [favorites, setFavorites] = useState<FavoritesResponse | null>(null);
  const [menu, setMenu] = useState<ContextMenuState & { fileId: number | null }>({
    open: false,
    x: 0,
    y: 0,
    fileId: null,
  });

  const seqRef = useRef(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(ROW_HEIGHT * 8);

  const extTrim = extInput.trim();
  const extValid = extTrim === '' || EXT_RE.test(extTrim);
  const extNorm = extValid && extTrim !== '' ? extTrim.toLowerCase() : undefined;

  const refreshHistory = useCallback(() => {
    window.studyhub?.search
      .historyList()
      .then((res) => setHistory(res.entries))
      .catch(() => undefined);
  }, []);
  const refreshFavorites = useCallback(() => {
    window.studyhub?.search
      .favoritesList()
      .then((res) => setFavorites(res))
      .catch(() => setFavorites(null));
  }, []);

  useEffect(() => {
    inputRef.current?.focus();
    refreshHistory();
    refreshFavorites();
    window.studyhub?.index
      .listRoots()
      .then((list) =>
        setRoots(list.map((root) => ({ id: root.id, displayName: root.displayName, path: root.path }))),
      )
      .catch(() => setRoots([]));
    window.studyhub?.document
      .tagsAll()
      .then((res) => setAllTags(res.items))
      .catch(() => setAllTags([]));
    const refocus = () => inputRef.current?.focus();
    const onQuickMode = (event: Event) => {
      const detail = (event as CustomEvent<{ active?: unknown }>).detail;
      setQuickActive(detail?.active === true);
    };
    window.addEventListener('studyhub:search-focus', refocus);
    window.addEventListener('studyhub:quick-search', onQuickMode);
    return () => {
      window.removeEventListener('studyhub:search-focus', refocus);
      window.removeEventListener('studyhub:quick-search', onQuickMode);
    };
  }, [refreshFavorites, refreshHistory]);

  // IME 조합 중에는 디바운스를 돌리지 않는다
  useEffect(() => {
    if (composing) return;
    const timer = window.setTimeout(() => setDebouncedQuery(rawQuery.trim()), DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [rawQuery, composing]);

  const queryKind = debouncedQuery.length > 0;
  const requestKey = JSON.stringify({
    mode: searchMode,
    query: debouncedQuery,
    kind,
    ext: extNorm ?? null,
    period: periodic,
    rootId: folder === 'all' ? null : folder,
    tag: searchMode === 'content' && tagFilter !== 'all' ? tagFilter : null,
    sort,
  });

  // 검색 실행 (의존성이 바뀌면 첫 페이지부터 다시)
  useEffect(() => {
    if (!queryKind) {
      // 검색어가 비워지면 비동기로 결과 상태를 초기화한다 (동기 setState 캐스케이드 방지)
      seqRef.current += 1;
      void Promise.resolve().then(() => {
        setItems([]);
        setContentItems([]);
        setItemsRequestKey(null);
        setItemsQuery('');
        setTotalCount(0);
        setHasMore(false);
        setStatus('idle');
        setSelectedId(null);
        setErrorMessage(null);
      });
      return;
    }
    // 검색 실행 — 상태 갱신은 타이머/프로미스 콜백에서만 수행 (동기 setState 캐스케이드 방지)
    const seq = ++seqRef.current;
    const bridge = window.studyhub;
    if (!bridge) {
      void Promise.resolve().then(() => {
        setStatus('error');
        setErrorMessage('프리로드 브리지에 연결되어 있지 않습니다.');
      });
      return;
    }
    const timer = window.setTimeout(() => {
      setStatus('loading');
      setErrorMessage(null);
      const onError = (error: unknown) => {
        if (seq !== seqRef.current) return;
        setStatus('error');
        setErrorMessage(error instanceof Error ? error.message : '검색 요청을 처리하지 못했습니다.');
      };
      if (searchMode === 'content') {
        void bridge.document
          .search({
            query: debouncedQuery,
            ...(folder !== 'all' ? { rootId: folder } : {}),
            ...(tagFilter !== 'all' ? { tag: tagFilter } : {}),
            limit: PAGE_SIZE,
            offset: 0,
          })
          .then((res) => {
            if (seq !== seqRef.current) return;
            setContentItems(res.items);
            setItemsRequestKey(requestKey);
            setItemsQuery(debouncedQuery);
            setTotalCount(res.totalCount);
            setHasMore(res.hasMore);
            setStatus('done');
            setSelectedId(res.items[0]?.sectionId ?? null);
            setScrollTop(0);
            if (listRef.current) listRef.current.scrollTop = 0;
          })
          .catch(onError);
      } else {
        void bridge.search
          .query({
          query: debouncedQuery,
          ...(kind !== 'all' ? { kind } : {}),
          ...(extNorm ? { ext: extNorm } : {}),
          ...(periodic !== 'all' ? { period: periodic } : {}),
          ...(folder !== 'all' ? { rootId: folder } : {}),
          sort,
          limit: PAGE_SIZE,
          offset: 0,
        })
          .then((res: SearchResponse) => {
          if (seq !== seqRef.current) return; // 오래된 응답 폐기
          setItems(res.items);
          setItemsRequestKey(requestKey);
          setItemsQuery(debouncedQuery);
          setTotalCount(res.totalCount);
          setHasMore(res.hasMore);
          setStatus('done');
          setSelectedId(res.items[0]?.id ?? null);
          setScrollTop(0);
          if (listRef.current) listRef.current.scrollTop = 0;
        })
          .catch(onError);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [debouncedQuery, kind, extNorm, periodic, folder, tagFilter, sort, retryNonce, queryKind, requestKey, searchMode]);

  // 가시 영역 측정
  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setViewportHeight(el.clientHeight));
    observer.observe(el);
    setViewportHeight(el.clientHeight);
    return () => observer.disconnect();
  }, [queryKind]);

  const recordHistory = useCallback(
    (query: string) => {
      const trimmed = query.trim();
      if (!trimmed) return;
      window.studyhub?.search
        .recordHistory(trimmed)
        .then(refreshHistory)
        .catch(() => undefined);
    },
    [refreshHistory],
  );

  // 현재 입력/필터와 정확히 일치하는 응답만 파일 액션을 허용한다.
  // 새 질의의 디바운스/로딩 중에는 이전 결과를 열거나 복사하지 않는다.
  const canActOnItems =
    queryKind &&
    !composing &&
    rawQuery.trim() === debouncedQuery &&
    status === 'done' &&
    itemsRequestKey === requestKey;

  const favoriteFilePaths = useMemo(
    () => new Set(favorites?.files.map((file) => file.path) ?? []),
    [favorites],
  );

  const toggleFileFavorite = useCallback(
    (item: SearchResultItem) => {
      if (!canActOnItems) return;
      window.studyhub?.search
        .toggleFavorite({ kind: 'file', fileId: item.id })
        .then(() => refreshFavorites())
        .catch(() => toast.error('즐겨찾기를 변경하지 못했습니다.'));
    },
    [canActOnItems, refreshFavorites],
  );

  const favoriteQuerySet = useMemo(
    () => new Set(favorites?.queries.map((entry) => entry.query) ?? []),
    [favorites],
  );
  const favoriteFolderSet = useMemo(
    () => new Set(favorites?.folders.map((entry) => entry.rootId) ?? []),
    [favorites],
  );
  const isQueryFavorite = debouncedQuery.length > 0 && favoriteQuerySet.has(debouncedQuery);
  const toggleQueryFavorite = useCallback(() => {
    const query = debouncedQuery;
    if (!query) return;
    window.studyhub?.search
      .toggleFavorite({ kind: 'query', query })
      .then(() => refreshFavorites())
      .catch(() => toast.error('즐겨찾기를 변경하지 못했습니다.'));
  }, [debouncedQuery, refreshFavorites]);
  const toggleFolderFavorite = useCallback(() => {
    if (folder === 'all') return;
    window.studyhub?.search
      .toggleFavorite({ kind: 'folder', rootId: folder })
      .then(() => refreshFavorites())
      .catch(() => toast.error('즐겨찾기를 변경하지 못했습니다.'));
  }, [folder, refreshFavorites]);

  const endQuickSearch = useCallback((mode: 'hide' | 'stay') => {
    setQuickActive(false);
    void window.studyhub?.window.dismissQuickSearch?.(mode).catch(() => undefined);
  }, []);

  const openFile = useCallback(
    (fileId: number) => {
      if (!canActOnItems) return;
      recordHistory(debouncedQuery);
      void window.studyhub?.search
        .openFile(fileId)
        .then((res) => {
          if (!res.ok) {
            toast.error(res.reason ?? Strings.search.openFailed);
          }
        })
        .catch(() => toast.error(Strings.search.openFailed));
    },
    [canActOnItems, debouncedQuery, recordHistory],
  );

  const openInViewer = useCallback(
    (item: SearchResultItem) => {
      if (!canActOnItems) return;
      const ext = (item.ext || '').toLowerCase();
      if (!VIEWER_EXTS.has(ext)) {
        // 지원하지 않는 형식은 외부 앱으로 연다
        openFile(item.id);
        return;
      }
      recordHistory(debouncedQuery);
      endQuickSearch('stay');
      openRoute('documents');
      window.requestAnimationFrame(() => {
        window.dispatchEvent(
          new CustomEvent('studyhub:open-document', {
            detail: {
              fileId: item.id,
              expected: { name: item.name, size: item.size, mtimeMs: item.mtimeMs },
            },
          }),
        );
      });
    },
    [canActOnItems, debouncedQuery, endQuickSearch, openFile, openRoute, recordHistory],
  );

  const revealFile = useCallback(
    (fileId: number) => {
      if (!canActOnItems) return;
      recordHistory(debouncedQuery);
      void window.studyhub?.search
        .revealFile(fileId)
        .then((res) => {
          if (!res.ok) toast.error(res.reason ?? Strings.search.openFailed);
        })
        .catch(() => toast.error(Strings.search.openFailed));
    },
    [canActOnItems, debouncedQuery, recordHistory],
  );

  const copyPath = useCallback(
    (fileId: number) => {
      if (!canActOnItems) return;
      void window.studyhub?.search
        .copyPath(fileId)
        .then((res) => {
          if (res.ok) toast.success(Strings.search.pathCopied);
          else toast.error(res.reason ?? Strings.search.copyFailed);
        })
        .catch(() => toast.error(Strings.search.copyFailed));
    },
    [canActOnItems],
  );

  const openDocumentPreview = useCallback(
    (item: DocumentSearchItem) => {
      if (!canActOnItems) return;
      recordHistory(debouncedQuery);
      endQuickSearch('stay');
      openRoute('documents');
      window.requestAnimationFrame(() => {
        window.dispatchEvent(
          new CustomEvent('studyhub:open-document', {
            detail: {
              fileId: item.fileId,
              ordinal: item.ordinal,
              sectionId: item.sectionId,
              query: debouncedQuery,
              expected: { name: item.name, size: item.size, mtimeMs: item.mtimeMs },
            },
          }),
        );
      });
    },
    [canActOnItems, debouncedQuery, endQuickSearch, openRoute, recordHistory],
  );

  const activeItems = searchMode === 'content' ? contentItems : items;

  const loadMore = useCallback(() => {
    const seq = seqRef.current;
    if (!canActOnItems || loadingMore) return;
    setLoadingMore(true);
    if (searchMode === 'content') {
      void window.studyhub?.document
        .search({
          query: debouncedQuery,
          ...(folder !== 'all' ? { rootId: folder } : {}),
          limit: PAGE_SIZE,
          offset: contentItems.length,
        })
        .then((res) => {
          if (seq !== seqRef.current) return;
          setContentItems((prev) => {
            const seen = new Set(prev.map((item) => item.sectionId));
            return [...prev, ...res.items.filter((item) => !seen.has(item.sectionId))];
          });
          setTotalCount(res.totalCount);
          setHasMore(res.hasMore);
        })
        .catch(() => toast.error('추가 결과를 불러오지 못했습니다.'))
        .finally(() => setLoadingMore(false));
      return;
    }
    void window.studyhub?.search
      .query({
        query: debouncedQuery,
        ...(kind !== 'all' ? { kind } : {}),
        ...(extNorm ? { ext: extNorm } : {}),
        ...(periodic !== 'all' ? { period: periodic } : {}),
        ...(folder !== 'all' ? { rootId: folder } : {}),
        sort,
        limit: PAGE_SIZE,
        offset: items.length,
      })
      .then((res) => {
        if (seq !== seqRef.current) return;
        setItems((prev) => {
          const seen = new Set(prev.map((item) => item.id));
          return [...prev, ...res.items.filter((item) => !seen.has(item.id))];
        });
        setTotalCount(res.totalCount);
        setHasMore(res.hasMore);
      })
      .catch(() => toast.error('추가 결과를 불러오지 못했습니다.'))
      .finally(() => setLoadingMore(false));
  }, [
    canActOnItems,
    contentItems.length,
    debouncedQuery,
    extNorm,
    folder,
    items.length,
    kind,
    loadingMore,
    periodic,
    searchMode,
    sort,
  ]);

  const selectedItem = useMemo(
    () => (searchMode === 'name' ? items.find((item) => item.id === selectedId) ?? null : null),
    [items, searchMode, selectedId],
  );

  const moveSelection = useCallback(
    (delta: number) => {
      if (activeItems.length === 0) return;
      setSelectedId((current) => {
        const index = activeItems.findIndex((item) =>
          searchMode === 'content' ? (item as DocumentSearchItem).sectionId === current : (item as SearchResultItem).id === current,
        );
        const next = index < 0 ? 0 : Math.min(activeItems.length - 1, Math.max(0, index + delta));
        const targetTop = next * ROW_HEIGHT;
        const container = listRef.current;
        if (container) {
          const viewTop = container.scrollTop;
          const viewBottom = viewTop + container.clientHeight;
          if (targetTop < viewTop) container.scrollTop = targetTop;
          else if (targetTop + ROW_HEIGHT > viewBottom) {
            container.scrollTop = targetTop + ROW_HEIGHT - container.clientHeight;
          }
        }
        const target = activeItems[next];
        return searchMode === 'content' ? (target as DocumentSearchItem).sectionId : (target as SearchResultItem).id;
      });
    },
    [activeItems, searchMode],
  );

  const onInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveSelection(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveSelection(-1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = activeItems.find((item) =>
        searchMode === 'content' ? (item as DocumentSearchItem).sectionId === selectedId : (item as SearchResultItem).id === selectedId,
      ) ?? activeItems[0];
      if (target) {
        if (searchMode === 'content') openDocumentPreview(target as DocumentSearchItem);
        else openInViewer(target as SearchResultItem);
      } else recordHistory(debouncedQuery);
    } else if (event.key === 'PageDown') {
      event.preventDefault();
      moveSelection(8);
    } else if (event.key === 'PageUp') {
      event.preventDefault();
      moveSelection(-8);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (rawQuery) {
        setRawQuery('');
        setDebouncedQuery('');
      } else if (quickActive) {
        // 전역 빠른 검색으로 숨김 상태에서 열렸다면 다시 숨겨 이전 앱으로 포커스를 돌려준다.
        endQuickSearch('hide');
      } else {
        inputRef.current?.blur();
      }
    } else if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
      const target = items.find((item) => item.id === selectedId) ?? items[0];
      if (target && listRef.current && canActOnItems) {
        event.preventDefault();
        const index = items.findIndex((item) => item.id === target.id);
        const rect = listRef.current.getBoundingClientRect();
        setMenu({
          open: true,
          x: Math.min(rect.right - 220, rect.left + 180),
          y: Math.min(window.innerHeight - 240, rect.top + index * ROW_HEIGHT + ROW_HEIGHT),
          fileId: target.id,
        });
      }
    }
  };

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    setScrollTop(event.currentTarget.scrollTop);
  };

  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIndex = Math.min(
    activeItems.length,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN,
  );
  const visibleItems = activeItems.slice(startIndex, endIndex);

  const openRowContextMenu = (event: ReactMouseEvent, item: SearchResultItem) => {
    event.preventDefault();
    if (!canActOnItems) return;
    setSelectedId(item.id);
    setMenu({ open: true, x: event.clientX, y: event.clientY, fileId: item.id });
  };

  const menuItems: ContextMenuItem[] = useMemo(() => {
    if (menu.fileId == null) return [];
    const current = items.find((item) => item.id === menu.fileId) ?? null;
    const isFav = current ? favoriteFilePaths.has(current.path) : false;
    return [
      { id: 'open', label: Strings.search.open, icon: FolderOpen, onSelect: () => openFile(menu.fileId!) },
      { id: 'reveal', label: Strings.search.showInFolder, icon: FolderSearch, onSelect: () => revealFile(menu.fileId!) },
      { id: 'copy', label: Strings.search.copyPath, icon: Copy, onSelect: () => copyPath(menu.fileId!), separatorAfter: true },
      {
        id: 'favorite',
        label: isFav ? Strings.search.removeFavorite : Strings.search.addFavorite,
        icon: Star,
        onSelect: () => {
          if (current) toggleFileFavorite(current);
        },
      },
    ];
  }, [copyPath, favoriteFilePaths, items, menu.fileId, openFile, revealFile, toggleFileFavorite]);

  const favoriteFileOpen = (file: FavoriteFileEntry) => {
    if (file.fileId == null) return;
    void window.studyhub?.search
      .openFile(file.fileId)
      .then((res) => {
        if (!res.ok) toast.error(res.reason ?? Strings.search.openFailed);
      })
      .catch(() => toast.error(Strings.search.openFailed));
  };

  const hasActiveFilter =
    kind !== 'all' || extNorm !== undefined || periodic !== 'all' || folder !== 'all';
  const resetFilters = () => {
    setKind('all');
    setExtInput('');
    setPeriodic('all');
    setFolder('all');
  };

  const clearHistory = () => {
    void window.studyhub?.search
      .clearHistory()
      .then(refreshHistory)
      .catch(() => undefined);
  };

  const selectedRootName = selectedItem
    ? (roots.find((root) => root.id === selectedItem.rootId)?.displayName ?? '—')
    : null;

  return (
    <div className="flex h-full min-w-0">
      {/* 좌측: 검색 바 + 결과 */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--sh-border)] bg-[var(--sh-surface)]/50 px-4">
          <Search className="size-4 shrink-0 text-[var(--sh-text-faint)]" aria-hidden="true" />
          <Input
            ref={inputRef}
            value={rawQuery}
            onChange={(event) => setRawQuery(event.target.value)}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={(event) => {
              setComposing(false);
              setRawQuery((event.target as HTMLInputElement).value);
            }}
            onKeyDown={onInputKeyDown}
            placeholder={Strings.search.placeholder}
            aria-label={Strings.search.inputLabel}
            role="combobox"
            aria-expanded={queryKind}
            aria-controls="search-results-listbox"
            aria-activedescendant={selectedId ? (searchMode === 'content' ? `search-result-section-${selectedId}` : `search-result-${selectedId}`) : undefined}
            aria-autocomplete="list"
            spellCheck={false}
            autoComplete="off"
            className="h-8 flex-1 border-0 bg-transparent px-0 shadow-none focus-visible:ring-1 focus-visible:ring-[var(--sh-border-strong)] focus-visible:outline-none dark:bg-transparent"
          />
          {quickActive && (
            <span className="shrink-0 whitespace-nowrap rounded-full border border-[var(--sh-border)] bg-[var(--sh-surface-2)] px-2 py-0.5 text-[11px] text-[var(--sh-text-muted)]">
              빠른 검색 · Esc로 닫기
            </span>
          )}
          {queryKind && (
            <button
              type="button"
              aria-label={isQueryFavorite ? Strings.search.removeFavorite : Strings.search.addFavorite}
              aria-pressed={isQueryFavorite}
              title={isQueryFavorite ? Strings.search.removeFavorite : Strings.search.addFavorite}
              onClick={toggleQueryFavorite}
              className={cn(
                'ml-1 shrink-0 rounded p-1 text-[var(--sh-text-faint)] hover:text-[var(--sh-warn)] focus-visible:outline-2 focus-visible:outline-[var(--sh-focus)]',
                isQueryFavorite && 'text-[var(--sh-warn)]',
              )}
            >
              <Star className="size-4" fill={isQueryFavorite ? 'currentColor' : 'none'} aria-hidden="true" />
            </button>
          )}
          {rawQuery && (
            <button
              type="button"
              aria-label="검색어 지우기"
              className="ml-1 rounded p-1 text-[var(--sh-text-faint)] hover:text-[var(--sh-text)] focus-visible:outline-2 focus-visible:outline-[var(--sh-focus)]"
              onClick={() => {
                setRawQuery('');
                setDebouncedQuery('');
                inputRef.current?.focus();
              }}
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
          {status === 'loading' && <Spinner className="ml-1 size-4 text-[var(--sh-text-faint)]" aria-label={Strings.search.loading} />}
        </div>

        {/* 필터 바 - 반응형 그룹화 */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--sh-border)] px-4 py-2" role="group" aria-label="검색 필터">
          <div className="flex items-center gap-2 border-r border-[var(--sh-border)] pr-2">
            <ToggleGroup
              type="single"
              value={searchMode}
              onValueChange={(value) => value && setSearchMode(value as SearchMode)}
              aria-label="검색 대상"
              size="sm"
            >
              <ToggleGroupItem value="name">{Strings.search.modeName}</ToggleGroupItem>
              <ToggleGroupItem value="content">{Strings.search.modeContent}</ToggleGroupItem>
            </ToggleGroup>
          </div>

          {searchMode === 'name' && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 border-r border-[var(--sh-border)] pr-2">
                <span className="text-[10px] font-medium uppercase tracking-wide text-[var(--sh-text-faint)] px-1">{Strings.search.filters}</span>
                <ToggleGroup
                  type="single"
                  value={kind}
                  onValueChange={(value) => value && setKind(value as KindFilter)}
                  aria-label="종류 필터"
                  size="sm"
                >
                  <ToggleGroupItem value="all">{Strings.search.kindAll}</ToggleGroupItem>
                  <ToggleGroupItem value="document">{Strings.search.kindDocument}</ToggleGroupItem>
                  <ToggleGroupItem value="image">{Strings.search.kindImage}</ToggleGroupItem>
                  <ToggleGroupItem value="other">{Strings.search.kindOther}</ToggleGroupItem>
                </ToggleGroup>
              </div>

              <Input
                value={extInput}
                onChange={(event) => setExtInput(event.target.value)}
                placeholder={Strings.search.extPlaceholder}
                aria-label={Strings.search.extLabel}
                aria-invalid={!extValid}
                spellCheck={false}
                autoComplete="off"
                maxLength={16}
                className={cn('h-7 w-22 text-xs shrink-0 focus-visible:ring-1 focus-visible:ring-[var(--sh-border-strong)] focus-visible:border-[var(--sh-border-strong)]', !extValid && 'border-[var(--sh-danger)]')}
              />

              <Select value={periodic} onValueChange={(value) => setPeriodic(value as SearchPeriod)}>
                <SelectTrigger size="sm" aria-label={Strings.search.periodLabel} className="h-7 shrink-0 text-xs min-w-[90px] max-w-[120px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">{Strings.search.periodAll}</SelectItem>
                    <SelectItem value="today">{Strings.search.periodToday}</SelectItem>
                    <SelectItem value="week">{Strings.search.periodWeek}</SelectItem>
                    <SelectItem value="month">{Strings.search.periodMonth}</SelectItem>
                    <SelectItem value="year">{Strings.search.periodYear}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="flex flex-1 min-w-0 items-center gap-2">
            <Select value={folder} onValueChange={setFolder}>
              <SelectTrigger size="sm" aria-label={Strings.search.folderLabel} className="h-7 max-w-[160px] min-w-[100px] text-xs">
                <SelectValue placeholder={Strings.search.folderAll} />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">{Strings.search.folderAll}</SelectItem>
                  {roots.map((root) => (
                    <SelectItem key={root.id} value={root.id}>
                      {root.displayName}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            {searchMode === 'content' && allTags.length > 0 && (
              <Select value={tagFilter} onValueChange={setTagFilter}>
                <SelectTrigger size="sm" aria-label={Strings.search.tagLabel} className="h-7 max-w-[180px] min-w-[100px] text-xs">
                  <SelectValue placeholder={Strings.search.tagAll} />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">{Strings.search.tagAll}</SelectItem>
                    {allTags.map((entry) => (
                      <SelectItem key={entry.tag} value={entry.tag}>
                        {entry.tag} ({entry.count.toLocaleString('ko-KR')})
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}
          </div>

          <div className="flex items-center gap-2 border-l border-[var(--sh-border)] pl-2">
            {folder !== 'all' && (
              <button
                type="button"
                aria-label={
                  favoriteFolderSet.has(folder) ? Strings.search.removeFavorite : Strings.search.addFavorite
                }
                aria-pressed={favoriteFolderSet.has(folder)}
                title={favoriteFolderSet.has(folder) ? Strings.search.removeFavorite : Strings.search.addFavorite}
                onClick={toggleFolderFavorite}
                className={cn(
                  'shrink-0 rounded p-1.5 text-[var(--sh-text-faint)] hover:text-[var(--sh-warn)] focus-visible:outline-2 focus-visible:outline-[var(--sh-focus)]',
                  favoriteFolderSet.has(folder) && 'text-[var(--sh-warn)]',
                )}
              >
                <Star
                  className="size-4"
                  fill={favoriteFolderSet.has(folder) ? 'currentColor' : 'none'}
                  aria-hidden="true"
                />
              </button>
            )}
            <Select value={sort} onValueChange={(value) => setSort(value as SearchSort)}>
              <SelectTrigger size="sm" aria-label={Strings.search.sortLabel} className="h-7 shrink-0 text-xs min-w-[90px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="relevance">{Strings.search.sortRelevance}</SelectItem>
                  <SelectItem value="name">{Strings.search.sortName}</SelectItem>
                  <SelectItem value="mtime">{Strings.search.sortMtime}</SelectItem>
                  <SelectItem value="size">{Strings.search.sortSize}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>

            {hasActiveFilter && (
              <Button variant="ghost" size="xs" onClick={resetFilters} className="text-xs text-[var(--sh-text-muted)] shrink-0">
                {Strings.search.resetFilters}
              </Button>
            )}
            {extTrim !== '' && !extValid && (
              <span role="alert" className="text-[11px] text-[var(--sh-danger-text)] shrink-0">
                {Strings.search.extInvalid}
              </span>
            )}
          </div>
        </div>

        {/* 결과 영역 */}
        {!queryKind ? (
          <SearchHome
            history={history}
            favorites={favorites}
            rootsLoaded={roots.length}
            onPickHistory={(query) => setRawQuery(query)}
            onClearHistory={clearHistory}
            onPickFavoriteQuery={(query) => setRawQuery(query)}
            onPickFavoriteFolder={(rootId) => setFolder(rootId)}
            onToggleFavoriteFolder={(rootId) => {
              void window.studyhub?.search
                .toggleFavorite({ kind: 'folder', rootId })
                .then(refreshFavorites)
                .catch(() => toast.error('즐겨찾기를 변경하지 못했습니다.'));
            }}
            onOpenFavoriteFile={favoriteFileOpen}
            onToggleFavoriteFile={(file) => {
              void window.studyhub?.search
                .toggleFavorite({ kind: 'file', path: file.path })
                .then(refreshFavorites)
                .catch(() => toast.error('즐겨찾기를 변경하지 못했습니다.'));
            }}
            onGotoSettings={() => openRoute('settings')}
          />
        ) : status === 'error' ? (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6">
            <Empty>
              <EmptyHeader>
                <AlertTriangle className="size-6 text-[var(--sh-warn)]" aria-hidden="true" />
                <EmptyTitle>{Strings.search.errorTitle}</EmptyTitle>
                <EmptyDescription>{errorMessage}</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => setRetryNonce((n) => n + 1)}>
                    <RotateCw className="mr-1 size-4" aria-hidden="true" />
                    {Strings.search.retry}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => { setKind('all'); setExtInput(''); setPeriodic('all'); setFolder('all'); setTagFilter('all'); }}>
                    필터 초기화
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => openRoute('settings')}>
                    <FolderOpen className="mr-1 size-4" aria-hidden="true" />
                    설정 확인
                  </Button>
                </div>
              </EmptyContent>
            </Empty>
          </div>
        ) : activeItems.length === 0 && status === 'loading' ? (
          <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden px-4 py-3" aria-hidden="true">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="flex items-center gap-3 px-4" style={{ height: ROW_HEIGHT }}>
                <Skeleton className="size-9 rounded-md shrink-0" />
                <div className="min-w-0 flex-1">
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="mt-1 h-3 w-1/2" />
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1 min-w-[90px]">
                  <Skeleton className="h-3 w-16" />
                  <Skeleton className="h-3 w-12" />
                </div>
              </div>
            ))}
          </div>
        ) : activeItems.length === 0 ? (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6">
            <Empty>
              <EmptyHeader>
                <SearchX className="size-6 text-[var(--sh-text-faint)]" aria-hidden="true" />
                <EmptyTitle>{Strings.search.emptyTitle}</EmptyTitle>
                <EmptyDescription>{Strings.search.emptyDescription}</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => { setKind('all'); setExtInput(''); setPeriodic('all'); setFolder('all'); setTagFilter('all'); }}>
                    <RotateCw className="mr-1 size-4" aria-hidden="true" />
                    필터 초기화
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => openRoute('settings')}>
                    <FolderOpen className="mr-1 size-4" aria-hidden="true" />
                    폴더 추가
                  </Button>
                </div>
              </EmptyContent>
            </Empty>
          </div>
        ) : (
          <>
            <div className="flex shrink-0 items-center justify-between gap-2 px-4 py-1.5 border-b border-[var(--sh-border)]">
              <p className="text-[11px] text-[var(--sh-text-muted)]" aria-live="polite" aria-atomic="true">
                {Strings.search.showingCount(activeItems.length, totalCount)}
              </p>
              {hasMore && (
                <span className="text-[11px] text-[var(--sh-text-faint)]">
                  더 불러오기 가능
                </span>
              )}
            </div>
            <div
              ref={listRef}
              id="search-results-listbox"
              role="listbox"
              data-result-query={itemsQuery}
              aria-label={Strings.search.inputLabel}
              aria-multiselectable="false"
              className="min-h-0 flex-1 overflow-y-auto outline-none"
              onScroll={onScroll}
            >
              <div style={{ height: activeItems.length * ROW_HEIGHT, position: 'relative' }}>
                {searchMode === 'content' ? (visibleItems as unknown as DocumentSearchItem[]).map((item, offset) => {
                  const section = item as DocumentSearchItem;
                  const index = startIndex + offset;
                  const selected = section.sectionId === selectedId;
                  return (
                    <div
                      key={section.sectionId}
                      id={`search-result-section-${section.sectionId}`}
                      role="option"
                      aria-selected={selected}
                      style={{ position: 'absolute', top: index * ROW_HEIGHT, left: 0, right: 0, height: ROW_HEIGHT }}
                      onClick={() => setSelectedId(section.sectionId)}
                      onDoubleClick={() => openDocumentPreview(section)}
                      className={cn(
                        'group flex cursor-default items-center gap-3 border-b border-[var(--sh-border)] px-4 outline-none',
                        selected ? 'bg-[var(--sh-surface-2)]' : 'hover:bg-[var(--sh-surface)]',
                      )}
                    >
                      <FileText className="size-9 shrink-0 text-[var(--sh-accent)]" aria-hidden="true" strokeWidth={1.5} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-[13px] font-medium text-[var(--sh-text)]">
                            <HighlightText text={section.name} query={debouncedQuery} />
                          </p>
                          <span className="shrink-0 text-[11px] text-[var(--sh-text-muted)]">{section.label}</span>
                          <Badge variant="outline" className="shrink-0 text-[10px] text-[var(--sh-text-muted)]">
                            {section.kind}
                          </Badge>
                        </div>
                        <p className="mt-1 truncate text-[12px] text-[var(--sh-text-muted)]">
                          <HighlightText text={section.snippet} query={debouncedQuery} />
                        </p>
                      </div>
                    </div>
                  );
                }) : (visibleItems as SearchResultItem[]).map((item, offset) => {
                  const index = startIndex + offset;
                  const selected = item.id === selectedId;
                  const RowIcon = kindIcon(item.kind);
                  const ExtIcon = extIcon(item.ext);
                  const isError = item.status === 'error';
                  return (
                    <div
                      key={item.id}
                      id={`search-result-${item.id}`}
                      role="option"
                      aria-selected={selected}
                      style={{ position: 'absolute', top: index * ROW_HEIGHT, left: 0, right: 0, height: ROW_HEIGHT }}
                      onClick={() => setSelectedId(item.id)}
                      onDoubleClick={() => openInViewer(item)}
                      onContextMenu={(event) => openRowContextMenu(event, item)}
                      className={cn(
                        'group flex cursor-default items-center gap-3 border-b border-[var(--sh-border)] px-4 outline-none',
                        selected
                          ? 'bg-[var(--sh-surface-2)]'
                          : 'hover:bg-[var(--sh-surface)]',
                      )}
                    >
                      <div className="relative flex shrink-0 items-center justify-center size-9">
                        <RowIcon className="size-7 text-[var(--sh-text-faint)]" aria-hidden="true" strokeWidth={1.5} />
                        {item.matchedIn === 'path' && (
                          <span className="absolute -top-0.5 -right-0.5 size-4 rounded-full bg-[var(--sh-accent)] text-[var(--sh-on-accent)] text-[9px] font-medium leading-none flex items-center justify-center"
                                aria-label={Strings.search.matchedInPath}>
                            #
                          </span>
                        )}
                        {isError && (
                          <span className="absolute -bottom-0.5 -right-0.5 size-4 rounded-full bg-[var(--sh-warn)] text-[var(--sh-on-accent)] text-[9px] font-medium leading-none flex items-center justify-center"
                                aria-label={Strings.search.errorBadge}>
                            !
                          </span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-[13px] font-medium text-[var(--sh-text)]">
                            <HighlightText text={item.name} query={debouncedQuery} />
                          </p>
                          {item.ext && (
                            <ExtIcon className="size-3.5 shrink-0 text-[var(--sh-text-faint)]" aria-hidden="true" strokeWidth={1.5} />
                          )}
                          {isError && (
                            <Badge variant="destructive" className="shrink-0 text-[10px]">
                              {Strings.search.errorBadge}
                            </Badge>
                          )}
                        </div>
                        <p className="mt-1 truncate text-[11px] text-[var(--sh-text-faint)]">
                          <HighlightText text={item.dirPath} query={debouncedQuery} />
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1 min-w-[90px]">
                        <span className="text-[11px] tabular-nums text-[var(--sh-text-muted)]">
                          {formatModified(item.mtimeMs)}
                        </span>
                        <span className="text-[11px] tabular-nums text-[var(--sh-text-faint)]">
                          {formatBytes(item.size)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
              {hasMore && (
                <div className="flex justify-center py-3">
                  <Button variant="outline" size="sm" onClick={loadMore} disabled={loadingMore}>
                    {loadingMore && <Loader2 className="mr-1 size-4 animate-spin" aria-hidden="true" />}
                    {Strings.search.loadMore} ({Strings.search.showingCount(activeItems.length, totalCount)})
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* 우측: 메타데이터 패널 - 개선된 시각적 계층 */}
      {selectedItem && (
        <aside
          className="flex w-72 shrink-0 flex-col border-l border-[var(--sh-border)] bg-[var(--sh-surface)]"
          aria-label={Strings.search.metadata}
        >
          <div className="border-b border-[var(--sh-border)] px-4 py-3">
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-medium uppercase tracking-wide text-[var(--sh-text-faint)]">
                {Strings.search.metadata}
              </p>
              <Button variant="ghost" size="icon-xs" onClick={() => copyPath(selectedItem.id)} aria-label={Strings.search.copyPath} title={Strings.search.copyPath} disabled={!canActOnItems}>
                <Copy className="size-4" aria-hidden="true" />
              </Button>
            </div>
            <p className="mt-2 break-words text-[13px] font-semibold leading-snug text-[var(--sh-text)]">
              <HighlightText text={selectedItem.name} query={debouncedQuery} />
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <Badge variant="secondary">{KIND_LABEL[selectedItem.kind]}</Badge>
              {selectedItem.ext && <Badge variant="outline">{selectedItem.ext}</Badge>}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-[11px] space-y-3">
            <div>
              <p className="text-[10px] font-medium uppercase tracking-wide text-[var(--sh-text-faint)] mb-1.5">
                기본 정보
              </p>
              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="shrink-0 text-[var(--sh-text-faint)]">{Strings.search.metaSize}</span>
                  <span className="truncate text-right tabular-nums text-[var(--sh-text)]">{formatBytes(selectedItem.size)}</span>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="shrink-0 text-[var(--sh-text-faint)]">{Strings.search.metaModified}</span>
                  <span className="truncate text-right tabular-nums text-[var(--sh-text)]">{formatModified(selectedItem.mtimeMs)}</span>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="shrink-0 text-[var(--sh-text-faint)]">{Strings.search.metaExt}</span>
                  <span className="truncate text-right tabular-nums text-[var(--sh-text)]">{selectedItem.ext || '—'}</span>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="shrink-0 text-[var(--sh-text-faint)]">{Strings.search.metaRoot}</span>
                  <span className="truncate text-right tabular-nums text-[var(--sh-text)]">{selectedRootName}</span>
                </div>
              </div>
            </div>
            <div>
              <p className="text-[10px] font-medium uppercase tracking-wide text-[var(--sh-text-faint)] mb-1.5">
                경로
              </p>
              <div className="break-all select-text text-[var(--sh-text-muted)] text-[11px] leading-relaxed">
                {selectedItem.path}
              </div>
            </div>
            <div>
              <p className="text-[10px] font-medium uppercase tracking-wide text-[var(--sh-text-faint)] mb-1.5">
                작업
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button variant="ghost" size="xs" disabled={!canActOnItems} onClick={() => openFile(selectedItem.id)} title={Strings.search.open}>
                  <FolderOpen className="mr-1 size-3.5" aria-hidden="true" />
                  {Strings.search.open}
                </Button>
                <Button variant="ghost" size="xs" disabled={!canActOnItems} onClick={() => revealFile(selectedItem.id)} title={Strings.search.showInFolder}>
                  <FolderSearch className="mr-1 size-3.5" aria-hidden="true" />
                  {Strings.search.showInFolder}
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  disabled={!canActOnItems}
                  onClick={() => toggleFileFavorite(selectedItem)}
                  aria-label={
                    favoriteFilePaths.has(selectedItem.path)
                      ? Strings.search.removeFavorite
                      : Strings.search.addFavorite
                  }
                  aria-pressed={favoriteFilePaths.has(selectedItem.path)}
                  title={
                    favoriteFilePaths.has(selectedItem.path)
                      ? Strings.search.removeFavorite
                      : Strings.search.addFavorite
                  }
                >
                  <Star
                    className={cn('size-4', favoriteFilePaths.has(selectedItem.path) && 'text-[var(--sh-warn)]')}
                    aria-hidden="true"
                    fill={favoriteFilePaths.has(selectedItem.path) ? 'currentColor' : 'none'}
                  />
                </Button>
              </div>
            </div>
          </div>
        </aside>
      )}

      <ContextMenu
        state={menu}
        items={menuItems}
        onClose={() => setMenu((prev) => ({ ...prev, open: false }))}
        ariaLabel={Strings.search.title}
      />
    </div>
  );
}

/** 빈 질의 상태: 최근 검색어 + 즐겨찾기 (SPEC-SEARCH-009) */
function SearchHome({
  history,
  favorites,
  rootsLoaded,
  onPickHistory,
  onClearHistory,
  onPickFavoriteQuery,
  onPickFavoriteFolder,
  onToggleFavoriteFolder,
  onOpenFavoriteFile,
  onToggleFavoriteFile,
  onGotoSettings,
}: {
  history: SearchHistoryEntry[];
  favorites: FavoritesResponse | null;
  rootsLoaded: number;
  onPickHistory: (query: string) => void;
  onClearHistory: () => void;
  onPickFavoriteQuery: (query: string) => void;
  onPickFavoriteFolder: (rootId: string) => void;
  onToggleFavoriteFolder: (rootId: string) => void;
  onOpenFavoriteFile: (file: FavoriteFileEntry) => void;
  onToggleFavoriteFile: (file: FavoriteFileEntry) => void;
  onGotoSettings: () => void;
}) {
  const hasFavorites =
    (favorites?.queries.length ?? 0) > 0 ||
    (favorites?.folders.length ?? 0) > 0 ||
    (favorites?.files.length ?? 0) > 0;
  const hasHistory = history.length > 0;

  const renderChip = (children: React.ReactNode, onClick: () => void, className?: string, disabled?: boolean) => (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex items-center gap-1.5 rounded-full border border-[var(--sh-border)] px-3 py-1.5 text-[12px]',
        disabled
          ? 'cursor-not-allowed text-[var(--sh-text-faint)] opacity-60'
          : 'text-[var(--sh-text)] hover:border-[var(--sh-border-strong)] hover:bg-[var(--sh-surface-2)] focus-visible:outline-2 focus-visible:outline-[var(--sh-focus)]',
        className,
      )}
    >
      {children}
    </button>
  );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
      <div className="mx-auto max-w-3xl">
        {/* 시작 가이드 카드 */}
        <div className="rounded-xl border border-[var(--sh-border)] bg-gradient-to-b from-[var(--sh-surface)] to-[var(--sh-surface-2)] p-5">
          <div className="flex items-start gap-3">
            <div className="flex shrink-0 items-center justify-center size-10 rounded-lg bg-[var(--sh-accent-solid)]/10 text-[var(--sh-accent)]">
              <Search className="size-5" aria-hidden="true" />
            </div>
            <div className="flex-1 min-w-0 pt-0.5">
              <h2 className="text-[14px] font-semibold text-[var(--sh-text)]">{Strings.search.homeHintTitle}</h2>
              <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--sh-text-muted)]">
                {Strings.search.homeHintDescription}{' '}
                <button
                  type="button"
                  onClick={onGotoSettings}
                  className="font-medium text-[var(--sh-accent)] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--sh-focus)]"
                >
                  {Strings.search.homeHintAction}
                </button>
                으로 이동하세요.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-[var(--sh-text-faint)]">
                <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--sh-surface-2)]">
                  <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-[var(--sh-bg)] rounded">Ctrl</kbd>
                  <span>+</span>
                  <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-[var(--sh-bg)] rounded">K</kbd>
                  <span>명령 팔레트</span>
                </span>
                <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--sh-surface-2)]">
                  <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-[var(--sh-bg)] rounded">Alt</kbd>
                  <span>+</span>
                  <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-[var(--sh-bg)] rounded">Space</kbd>
                  <span>빠른 검색</span>
                </span>
              </div>
            </div>
          </div>
        </div>

        {hasHistory && (
          <section className="mt-6" aria-label={Strings.search.recentSearches}>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-[var(--sh-text-faint)]">
                <Clock className="size-3.5" aria-hidden="true" />
                {Strings.search.recentSearches}
              </h3>
              <button
                type="button"
                onClick={onClearHistory}
                className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-[var(--sh-text-muted)] hover:text-[var(--sh-danger-text)] focus-visible:outline-2 focus-visible:outline-[var(--sh-focus)]"
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                {Strings.search.clearHistory}
              </button>
            </div>
            <ul className="flex flex-wrap gap-2">
              {history.map((entry) => (
                <li key={entry.query}>
                  {renderChip(entry.query, () => onPickHistory(entry.query))}
                </li>
              ))}
            </ul>
          </section>
        )}

        {(favorites?.queries.length ?? 0) > 0 && (
          <section className="mt-6" aria-label={Strings.search.favoriteQueries}>
            <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-[var(--sh-text-faint)]">
              <Star className="size-3.5 text-[var(--sh-warn)]" fill="currentColor" aria-hidden="true" />
              {Strings.search.favoriteQueries}
            </h3>
            <ul className="flex flex-wrap gap-2">
              {favorites?.queries.map((entry) => (
                <li key={entry.query}>
                  {renderChip(
                    <>
                      <Star className="size-3 text-[var(--sh-warn)]" fill="currentColor" aria-hidden="true" />
                      {entry.query}
                    </>,
                    () => onPickFavoriteQuery(entry.query),
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {(favorites?.folders.length ?? 0) > 0 && (
          <section className="mt-6" aria-label={Strings.search.favoriteFolders}>
            <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-[var(--sh-text-faint)]">
              <FolderOpen className="size-3.5" aria-hidden="true" />
              {Strings.search.favoriteFolders}
            </h3>
            <ul className="flex flex-wrap gap-2">
              {favorites?.folders.map((folder) => (
                <li key={folder.rootId} className="flex items-center gap-1.5">
                  {renderChip(
                    folder.displayName,
                    () => onPickFavoriteFolder(folder.rootId),
                    undefined,
                    !folder.exists,
                  )}
                  <button
                    type="button"
                    onClick={() => onToggleFavoriteFolder(folder.rootId)}
                    aria-label={Strings.search.removeFavorite}
                    title={Strings.search.removeFavorite}
                    className="rounded p-1 text-[var(--sh-warn)] focus-visible:outline-2 focus-visible:outline-[var(--sh-focus)] hover:bg-[var(--sh-warn)]/10"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {(favorites?.files.length ?? 0) > 0 && (
          <section className="mt-6" aria-label={Strings.search.favoriteFiles}>
            <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-[var(--sh-text-faint)]">
              <Star className="size-3.5 text-[var(--sh-warn)]" fill="currentColor" aria-hidden="true" />
              {Strings.search.favoriteFiles}
            </h3>
            <ul className="overflow-hidden rounded-lg border border-[var(--sh-border)] divide-y divide-[var(--sh-border)]">
              {favorites?.files.map((file) => (
                <li
                  key={file.path}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-[var(--sh-surface-2)] transition-colors"
                >
                  <div className="flex shrink-0 items-center justify-center size-8 rounded-lg bg-[var(--sh-surface-2)] text-[var(--sh-text-faint)]">
                    <FileText className="size-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className={cn('truncate text-[13px]', file.exists ? 'text-[var(--sh-text)]' : 'text-[var(--sh-text-faint)]')}>
                      {file.name}
                    </p>
                    <p className="truncate text-[11px] text-[var(--sh-text-faint)]">
                      {file.exists ? file.path : '인덱스에서 찾을 수 없습니다 — 재인덱싱이 필요합니다.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!file.exists}
                    onClick={() => onOpenFavoriteFile(file)}
                    className="shrink-0 rounded p-1.5 text-[var(--sh-text-muted)] hover:text-[var(--sh-text)] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-[var(--sh-focus)]"
                    aria-label={Strings.search.open}
                    title={Strings.search.open}
                  >
                    <FolderOpen className="size-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleFavoriteFile(file)}
                    className="shrink-0 rounded p-1.5 text-[var(--sh-warn)] focus-visible:outline-2 focus-visible:outline-[var(--sh-focus)] hover:bg-[var(--sh-warn)]/10"
                    aria-label={Strings.search.removeFavorite}
                    aria-pressed="true"
                    title={Strings.search.removeFavorite}
                  >
                    <Star className="size-4" fill="currentColor" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {!hasFavorites && !hasHistory && rootsLoaded === 0 && (
          <div className="mt-6 text-center">
            <p className="text-[12px] text-[var(--sh-text-faint)]">
              {Strings.search.indexHint}{' '}
              <button
                type="button"
                onClick={onGotoSettings}
                className="font-medium text-[var(--sh-accent)] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--sh-focus)]"
              >
                {Strings.search.indexHintAction}
              </button>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
