import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getDocument,
  GlobalWorkerOptions,
  TextLayer,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from 'pdfjs-dist';
import { StudyHubRangeTransport } from '@/lib/pdf-transport';
import { PdfTextCache, appendPdfMatches, highlightPdfTextDivs, pdfTextFromItems } from '@/lib/pdf-text';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Strings } from '@/lib/strings';
import './PdfViewer.css';

GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).href;

/** 대형 문서에서도 DOM/캔버스/텍스트 메모리를 유지하기 위한 상한. */
const MAX_RENDERED_PAGES = 8;
const PAGE_GAP = 12;
const A4_RATIO = 842 / 595;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

function sameNumbers(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function PdfPage({
  document,
  pageNumber,
  width,
  query,
  onRatio,
}: {
  document: PDFDocumentProxy;
  pageNumber: number;
  width: number;
  query: string;
  onRatio: (pageNumber: number, ratio: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const highlightsRef = useRef<{ divs: HTMLElement[]; texts: string[] } | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  // 렌더 effect 내부에서는 최신 query를 ref로 읽는다 (query를 deps에 넣으면 페이지 전체가 재렌더링됨)
  const queryRef = useRef(query);
  useEffect(() => {
    queryRef.current = query;
  }, [query]);

  useEffect(() => {
    let cancelled = false;
    let page: PDFPageProxy | null = null;
    let renderTask: ReturnType<PDFPageProxy['render']> | null = null;
    let textLayer: TextLayer | null = null;
    const canvas = canvasRef.current;
    const container = textLayerRef.current;
    if (!canvas || !container || width <= 0) return undefined;

    void (async () => {
      try {
        page = await document.getPage(pageNumber);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const scale = width / base.width;
        const viewport = page.getViewport({ scale });
        // 고DPI에서도 과도한 메모리를 쓰지 않도록 2배까지만 렌더링한다.
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        const renderViewport = page.getViewport({ scale: scale * pixelRatio });
        canvas.width = Math.ceil(renderViewport.width);
        canvas.height = Math.ceil(renderViewport.height);
        canvas.style.width = `${Math.ceil(viewport.width)}px`;
        canvas.style.height = `${Math.ceil(viewport.height)}px`;
        onRatio(pageNumber, viewport.height / viewport.width);

        renderTask = page.render({ canvas, viewport: renderViewport });
        await renderTask.promise;
        if (cancelled) return;

        const content = await page.getTextContent();
        if (cancelled) return;
        container.replaceChildren();
        container.style.setProperty('--total-scale-factor', String(viewport.scale));
        textLayer = new TextLayer({ textContentSource: content, container, viewport });
        await textLayer.render();
        if (cancelled) return;
        highlightsRef.current = { divs: textLayer.textDivs, texts: textLayer.textContentItemsStr };
        setStatus('ready');
        // 텍스트 레이어가 (재)렌더링된 직후 현재 검색어 하이라이트를 즉시 적용한다.
        // status가 이미 'ready'인 재렌더(컨테이너 폭 변경 등)에서는 [query, status] effect가
        // 다시 실행되지 않으므로 여기서도 적용해 하이라이트가 사라지지 않게 한다.
        highlightPdfTextDivs(highlightsRef.current.divs, highlightsRef.current.texts, queryRef.current);
      } catch (error) {
        if (cancelled) return;
        if (error instanceof Error && error.name === 'RenderingCancelledException') return;
        setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
      page?.cleanup();
      canvas.width = 0;
      canvas.height = 0;
      container.replaceChildren();
      highlightsRef.current = null;
    };
  }, [document, pageNumber, width, onRatio]);

  // 검색어가 바뀔 때 페이지를 다시 렌더링하지 않고 텍스트 레이어만 강조한다.
  useEffect(() => {
    const highlights = highlightsRef.current;
    if (!highlights) return;
    highlightPdfTextDivs(highlights.divs, highlights.texts, query);
  }, [query, status]);

  return (
    <>
      <canvas ref={canvasRef} aria-label={`PDF ${pageNumber}페이지`} className="block bg-white" />
      <div
        ref={textLayerRef}
        className="studyhub-pdf-text-layer"
        aria-label={`${pageNumber}페이지 텍스트`}
        data-page-text-layer={pageNumber}
      />
      {status === 'loading' && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-[var(--sh-text-muted)]">
          {Strings.documentViewer.pageLoading}
        </div>
      )}
      {status === 'error' && (
        <div className="absolute inset-0 flex items-center justify-center bg-white/80 p-4 text-center text-xs text-[var(--sh-danger)]">
          {Strings.documentViewer.pageError}
        </div>
      )}
    </>
  );
}

export function PdfViewer({
  fileId,
  size,
  initialPage = 1,
  query = '',
  onPageChange,
}: {
  fileId: number;
  size: number;
  initialPage?: number;
  query?: string;
  onPageChange?: (pageNumber: number) => void;
}) {
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState('');
  const [zoom, setZoom] = useState(1);
  const [containerWidth, setContainerWidth] = useState(0);
  const [currentPage, setCurrentPage] = useState(() => Math.max(1, initialPage));
  const [activePages, setActivePages] = useState<number[]>([]);
  const [ratios, setRatios] = useState<Record<number, number>>({});
  const [searchQuery, setSearchQuery] = useState(query);
  const [matches, setMatches] = useState<number[]>([]);
  const [matchIndex, setMatchIndex] = useState(0);
  const [searching, setSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const loadGeneration = useRef(0);
  const searchGeneration = useRef(0);
  const textCacheRef = useRef<PdfTextCache | null>(null);
  const lastReportedPage = useRef(Math.max(1, initialPage));
  const lastNavigation = useRef<{ document: PDFDocumentProxy; page: number } | null>(null);
  const lastQueryProp = useRef(query);
  // 코드로 실행한 페이지 이동의 목표. 목표 페이지가 실제 뷰포트에 들어올 때까지
  // 스크롤 위치 기반 현재 페이지 계산이 목표를 덮어쓰지 않도록 한다.
  const pendingLanding = useRef<number | null>(null);

  useEffect(() => {
    const generationId = ++loadGeneration.current;
    let loadingTask: ReturnType<typeof getDocument> | null = null;
    let transport: StudyHubRangeTransport | null = null;
    void (async () => {
      try {
        transport = new StudyHubRangeTransport(fileId, size);
        const init = {
          range: transport,
          // 타입 선언에는 없지만 런타임에서 코드 실행을 막는 옵션을 함께 전달한다.
          isEvalSupported: false,
          useWorkerFetch: false,
          useSystemFonts: false,
          maxImageSize: 16_000_000,
          stopAtErrors: true,
        } as Parameters<typeof getDocument>[0] & { isEvalSupported: boolean };
        loadingTask = getDocument(init);
        const loaded = await loadingTask.promise;
        if (generationId !== loadGeneration.current) return;
        textCacheRef.current = new PdfTextCache();
        setDocument(loaded);
        setNumPages(loaded.numPages);
        setStatus('ready');
      } catch {
        if (generationId !== loadGeneration.current) return;
        setErrorMessage(Strings.documentViewer.loadFailed);
        setStatus('error');
      }
    })();
    return () => {
      loadGeneration.current += 1;
      transport?.abort();
      void loadingTask?.destroy();
    };
  }, [fileId, size]);

  // 검색 결과에서 같은 문서의 다른 검색어로 이동할 때 하이라이트를 갱신한다.
  useEffect(() => {
    if (lastQueryProp.current === query) return;
    lastQueryProp.current = query;
    queueMicrotask(() => setSearchQuery(query));
  }, [query]);

  // 컨테이너 폭에 맞춘 페이지 폭(100% = 폭 맞춤)을 계산한다.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!document || !scroller || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => setContainerWidth(Math.max(280, scroller.clientWidth - 32));
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    requestAnimationFrame(measure);
    return () => observer.disconnect();
  }, [document]);

  const pageWidth = Math.max(1, Math.floor((containerWidth || 720) * zoom));

  const onRatio = useCallback((pageNumber: number, ratio: number) => {
    if (!Number.isFinite(ratio) || ratio <= 0) return;
    setRatios((previous) => (Math.abs((previous[pageNumber] ?? 0) - ratio) < 0.0001 ? previous : { ...previous, [pageNumber]: ratio }));
  }, []);

  // 페이지 위치는 CSS 여백(12px, 인접 마진은 겹쳐서 12px)과 계산된 페이지 높이로
  // 미리 구한다. 스크롤마다 1000개 노드의 offsetTop/offsetHeight를 읽지 않기 위함이다.
  const pageMetrics = useMemo(() => {
    const tops = new Array<number>(numPages + 1).fill(0);
    const heights = new Array<number>(numPages + 1).fill(0);
    let top = PAGE_GAP;
    for (let page = 1; page <= numPages; page += 1) {
      const height = Math.round(pageWidth * (ratios[page] ?? A4_RATIO));
      tops[page] = top;
      heights[page] = height;
      top += height + PAGE_GAP;
    }
    return { tops, heights, totalHeight: top };
  }, [numPages, pageWidth, ratios]);
  const pageMetricsRef = useRef(pageMetrics);
  useEffect(() => {
    pageMetricsRef.current = pageMetrics;
  }, [pageMetrics]);

  // 가상화: 렌더링 범위 밖의 페이지는 위/아래 여백으로 대체해 DOM과 메모리를 줄인다.
  const firstRendered = activePages[0] ?? 1;
  const lastRendered = activePages[activePages.length - 1] ?? firstRendered;
  const topSpacer = Math.max(0, (pageMetrics.tops[firstRendered] ?? PAGE_GAP) - PAGE_GAP);
  const bottomSpacer = Math.max(
    0,
    pageMetrics.totalHeight -
      ((pageMetrics.tops[lastRendered] ?? 0) + (pageMetrics.heights[lastRendered] ?? 0) + PAGE_GAP),
  );

  const goToPage = useCallback(
    (requested: number, behavior: ScrollBehavior = 'smooth') => {
      const bounded = Math.min(Math.max(1, Math.round(requested) || 1), Math.max(1, numPages));
      pendingLanding.current = bounded;
      setCurrentPage(bounded);
      if (lastReportedPage.current !== bounded) {
        lastReportedPage.current = bounded;
        onPageChange?.(bounded);
      }
      requestAnimationFrame(() => {
        const scroller = scrollRef.current;
        if (!scroller) return;
        const top = Math.max(0, (pageMetricsRef.current.tops[bounded] ?? 0) - PAGE_GAP);
        scroller.scrollTo({ top, behavior: prefersReducedMotion() ? 'auto' : behavior });
      });
    },
    [numPages, onPageChange],
  );

  // 페이지 높이가 실제 비율로 바뀌면 목표 페이지의 위치가 달라지므로 다시 맞춘다.
  useEffect(() => {
    if (!document) return undefined;
    const target = pendingLanding.current;
    if (target === null) return undefined;
    const frame = requestAnimationFrame(() => {
      const scroller = scrollRef.current;
      if (!scroller) return;
      const top = Math.max(0, (pageMetrics.tops[target] ?? 0) - PAGE_GAP);
      if (Math.abs(scroller.scrollTop - top) > 1) scroller.scrollTop = top;
    });
    return () => cancelAnimationFrame(frame);
  }, [activePages, document, pageMetrics]);

  // 폭 측정 전에 이동하면 페이지 높이가 바뀌며 1페이지로 되돌아갈 수 있으므로,
  // 실제 컨테이너 폭이 확정된 뒤 문서/초기 페이지당 한 번만 이동한다.
  useEffect(() => {
    if (!document || containerWidth <= 0) return undefined;
    const last = lastNavigation.current;
    if (last?.document === document && last.page === initialPage) return undefined;
    let cancelled = false;
    const frame = requestAnimationFrame(() => {
      if (cancelled) return;
      lastNavigation.current = { document, page: initialPage };
      goToPage(initialPage, 'auto');
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [containerWidth, document, goToPage, initialPage]);

  // 스크롤 위치 기준으로 현재 페이지와 렌더링할 페이지(최대 8개)를 계산한다.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!document || !scroller) return undefined;
    let frame = 0;
    const update = () => {
      frame = 0;
      const scrollTop = scroller.scrollTop;
      const height = scroller.clientHeight;
      const probe = scrollTop + height * 0.35;
      const margin = Math.max(600, height * 1.25);
      const { tops, heights } = pageMetrics;
      // probe가 속한 페이지(또는 가장 가까운 페이지)를 이진 탐색으로 찾는다.
      let low = 1;
      let high = numPages;
      let index = 1;
      while (low <= high) {
        const mid = (low + high) >> 1;
        if ((tops[mid] ?? 0) <= probe) {
          index = mid;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
      let current = index;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let candidate = Math.max(1, index - 1); candidate <= Math.min(numPages, index + 1); candidate += 1) {
        const top = tops[candidate] ?? 0;
        const bottom = top + (heights[candidate] ?? 0);
        if (top <= probe && bottom > probe) {
          current = candidate;
          break;
        }
        const distance = Math.abs((top + bottom) / 2 - probe);
        if (distance < bestDistance) {
          bestDistance = distance;
          current = candidate;
        }
      }
      // 뷰포트 ± 여유 범위에 걸친 페이지만 렌더링 대상으로 모은다.
      const viewTop = scrollTop - margin;
      const viewBottom = scrollTop + height + margin;
      let first = numPages + 1;
      low = 1;
      high = numPages;
      while (low <= high) {
        const mid = (low + high) >> 1;
        if ((tops[mid] ?? 0) + (heights[mid] ?? 0) > viewTop) {
          first = mid;
          high = mid - 1;
        } else {
          low = mid + 1;
        }
      }
      let last = 0;
      low = 1;
      high = numPages;
      while (low <= high) {
        const mid = (low + high) >> 1;
        if ((tops[mid] ?? 0) < viewBottom) {
          last = mid;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
      const visible = Math.max(0, last - first + 1);
      let start = first;
      let end = last;
      if (visible > MAX_RENDERED_PAGES) {
        const half = Math.floor(MAX_RENDERED_PAGES / 2);
        start = Math.max(first, Math.min(current - half, last - MAX_RENDERED_PAGES + 1));
        end = Math.min(last, start + MAX_RENDERED_PAGES - 1);
      }
      const nextActive: number[] = [];
      for (let page = Math.max(1, start); page <= Math.min(numPages, end); page += 1) {
        nextActive.push(page);
      }
      if (nextActive.length === 0) nextActive.push(current);
      setActivePages((previous) => (sameNumbers(previous, nextActive) ? previous : nextActive));
      // 코드로 이동한 목표 페이지가 아직 뷰포트에 들어오지 않았다면 목표를 유지한다.
      if (pendingLanding.current !== null) {
        if (current !== pendingLanding.current) return;
        pendingLanding.current = null;
      }
      setCurrentPage((previous) => (previous === current ? previous : current));
      if (lastReportedPage.current !== current) {
        lastReportedPage.current = current;
        onPageChange?.(current);
      }
    };
    const onScroll = () => {
      if (frame === 0) frame = requestAnimationFrame(update);
    };
    // 사용자가 직접 스크롤하면 코드 이동 목표 고정을 해제한다.
    const cancelPending = () => {
      pendingLanding.current = null;
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    scroller.addEventListener('wheel', cancelPending, { passive: true });
    scroller.addEventListener('pointerdown', cancelPending);
    scroller.addEventListener('touchstart', cancelPending, { passive: true });
    scroller.addEventListener('keydown', cancelPending);
    frame = requestAnimationFrame(update);
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('wheel', cancelPending);
      scroller.removeEventListener('pointerdown', cancelPending);
      scroller.removeEventListener('touchstart', cancelPending);
      scroller.removeEventListener('keydown', cancelPending);
    };
  }, [document, numPages, onPageChange, pageMetrics]);

  // 문서 내 검색: 텍스트 캐시를 이용하고 검색 세대/취소를 확인한다.
  useEffect(() => {
    const generationId = ++searchGeneration.current;
    const trimmed = searchQuery.trim();
    if (!document || trimmed.length === 0) {
      queueMicrotask(() => {
        if (generationId !== searchGeneration.current) return;
        setMatches([]);
        setMatchIndex(0);
        setSearching(false);
        setSearchFailed(false);
      });
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setSearching(true);
      setSearchFailed(false);
      void (async () => {
        const found: number[] = [];
        const textCache = (textCacheRef.current ??= new PdfTextCache());
        try {
          for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
            if (generationId !== searchGeneration.current) return;
            let text = textCache.get(pageNumber);
            if (text === undefined) {
              const page = await document.getPage(pageNumber);
              const content = await page.getTextContent();
              text = pdfTextFromItems(content.items as { str?: unknown; hasEOL?: unknown }[]);
              textCache.set(pageNumber, text);
            }
            const keepGoing = appendPdfMatches(found, pageNumber, text, trimmed);
            if (!keepGoing) break;
            // 대형 문서에서도 UI가 멈추지 않도록 주기적으로 이벤트 루프에 양보한다.
            if (pageNumber % 8 === 0) await new Promise((resolve) => window.setTimeout(resolve, 0));
          }
          if (generationId !== searchGeneration.current) return;
          setMatches(found);
          setMatchIndex(0);
          if (found.length > 0) goToPage(found[0]);
        } catch {
          if (generationId !== searchGeneration.current) return;
          setMatches([]);
          setMatchIndex(0);
          setSearchFailed(true);
        } finally {
          if (generationId === searchGeneration.current) setSearching(false);
        }
      })();
    }, 180);
    return () => {
      searchGeneration.current += 1;
      window.clearTimeout(timer);
    };
  }, [document, goToPage, searchQuery]);

  // 앱 어디에서든 Ctrl+F로 PDF 검색 입력에 포커스한다.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'f') return;
      event.preventDefault();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const moveMatch = useCallback(
    (delta: number) => {
      if (matches.length === 0) return;
      const next = (matchIndex + delta + matches.length) % matches.length;
      setMatchIndex(next);
      goToPage(matches[next]);
    },
    [goToPage, matchIndex, matches],
  );

  const selectedMatchPage = matches[matchIndex] ?? null;

  if (status === 'loading') {
    return (
      <div className="flex h-full items-center justify-center text-sm text-[var(--sh-text-muted)]" role="status">
        {Strings.documentViewer.loading}
      </div>
    );
  }
  if (status === 'error' || !document) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-center text-sm text-[var(--sh-danger)]" role="alert">
        {errorMessage || Strings.documentViewer.loadFailed}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="studyhub-pdf-toolbar flex flex-wrap items-center gap-2 border-b border-[var(--sh-border)] bg-[var(--sh-surface)]/50 px-3 py-2">
        <div className="flex items-center gap-1 border-r border-[var(--sh-border)] pr-2">
          <Button variant="outline" size="sm" onClick={() => goToPage(currentPage - 1)} disabled={currentPage <= 1} aria-label={Strings.documentViewer.previousPage}>
            ‹
          </Button>
          <label className="flex items-center gap-1 text-xs text-[var(--sh-text-muted)]">
            <Input
              key={currentPage}
              aria-label={Strings.documentViewer.pageInput}
              type="number"
              min={1}
              max={numPages}
              defaultValue={currentPage}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                goToPage(Number((event.target as HTMLInputElement).value));
              }}
              onBlur={(event) => goToPage(Number(event.target.value))}
              className="h-8 w-16 text-center text-xs"
            />
            <span className="text-[var(--sh-text-faint)]">/ {numPages.toLocaleString('ko-KR')}</span>
          </label>
          <Button variant="outline" size="sm" onClick={() => goToPage(currentPage + 1)} disabled={currentPage >= numPages} aria-label={Strings.documentViewer.nextPage}>
            ›
          </Button>
        </div>
        <div className="flex items-center gap-1 border-r border-[var(--sh-border)] pr-2">
          <Button variant="outline" size="sm" onClick={() => setZoom((value) => Math.max(0.5, Number((value - 0.25).toFixed(2))))} disabled={zoom <= 0.5} aria-label={Strings.documentViewer.zoomOut}>
            −
          </Button>
          <span className="min-w-12 text-center text-xs text-[var(--sh-text-muted)] tabular-nums">{Math.round(zoom * 100)}%</span>
          <Button variant="outline" size="sm" onClick={() => setZoom((value) => Math.min(3, Number((value + 0.25).toFixed(2))))} disabled={zoom >= 3} aria-label={Strings.documentViewer.zoomIn}>
            +
          </Button>
        </div>
        <div className="flex flex-1 items-center gap-1.5 min-w-0">
          <Input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Enter') {
                event.preventDefault();
                if (matches.length === 0) return;
                moveMatch(event.shiftKey ? -1 : 1);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                setSearchQuery('');
                searchInputRef.current?.blur();
              }
            }}
            placeholder={Strings.documentViewer.findPlaceholder}
            aria-label={Strings.documentViewer.findPlaceholder}
            spellCheck={false}
            autoComplete="off"
            className="h-8 min-w-0 flex-1 text-xs focus-visible:ring-1 focus-visible:ring-[var(--sh-border-strong)] focus-visible:border-[var(--sh-border-strong)]"
          />
          <Button variant="outline" size="sm" onClick={() => moveMatch(-1)} disabled={matches.length === 0} aria-label={Strings.documentViewer.previousMatch}>
            ↑
          </Button>
          <Button variant="outline" size="sm" onClick={() => moveMatch(1)} disabled={matches.length === 0} aria-label={Strings.documentViewer.nextMatch}>
            ↓
          </Button>
          <span className="min-w-16 text-[11px] text-[var(--sh-text-faint)] tabular-nums" aria-live="polite">
            {searching
              ? Strings.documentViewer.searching
              : searchFailed
                ? Strings.documentViewer.searchFailed
                : searchQuery.trim()
                  ? matches.length > 0
                    ? `${matchIndex + 1}/${matches.length}`
                    : Strings.documentViewer.noMatch
                  : ''}
          </span>
        </div>
      </div>
      <div
        ref={scrollRef}
        className="relative min-h-0 flex-1 overflow-auto bg-[var(--sh-surface-2)]/30 px-3"
        tabIndex={0}
        aria-label={Strings.documentViewer.scrollArea}
        data-page-count={numPages}
        data-current-page={currentPage}
      >
        {topSpacer > 0 && <div aria-hidden="true" style={{ height: topSpacer }} />}
        {Array.from({ length: Math.max(0, lastRendered - firstRendered + 1) }, (_, index) => firstRendered + index).map((pageNumber) => {
          const height = Math.round(pageWidth * (ratios[pageNumber] ?? A4_RATIO));
          return (
            <div
              key={pageNumber}
              data-page-number={pageNumber}
              data-rendered="true"
              data-current-match={selectedMatchPage === pageNumber ? 'true' : 'false'}
              className="studyhub-pdf-page relative mx-auto my-3 bg-white shadow-[var(--sh-shadow-sm)]"
              style={{ width: pageWidth, height }}
            >
              <PdfPage document={document} pageNumber={pageNumber} width={pageWidth} query={searchQuery} onRatio={onRatio} />
            </div>
          );
        })}
        {bottomSpacer > 0 && <div aria-hidden="true" style={{ height: bottomSpacer }} />}
      </div>
    </div>
  );
}
