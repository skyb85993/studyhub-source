/**
 * 파일 인덱스 섹션 (설정 화면) — GOAL-3-1.
 * 폴더 추가/제거/재인덱싱, 진행률과 문서 본문 추출 상태/오류 표시. 원본은 읽기 전용.
 */
import { useEffect, useState } from 'react';
import {
  FolderPlus,
  FolderSync,
  Trash2,
  FolderSearch,
  Pause,
  Play,
  X,
  Loader2,
  FileWarning,
} from 'lucide-react';
import { toast } from 'sonner';
import { Strings } from '@/lib/strings';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import type { DocumentExtractionStatus, IndexedRootDto, IndexJobStatus, OcrStatusPayload } from '../../shared/ipc';

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export function IndexSection() {
  const bridgeAvailable = typeof window !== 'undefined' && Boolean(window.studyhub?.index);
  const [roots, setRoots] = useState<IndexedRootDto[] | null>(null);
  const [job, setJob] = useState<IndexJobStatus | null>(null);
  const [documentStatus, setDocumentStatus] = useState<DocumentExtractionStatus | null>(null);
  const [ocrStatus, setOcrStatus] = useState<OcrStatusPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<IndexedRootDto | null>(null);

  const refreshRoots = () => {
    window.studyhub?.index
      .listRoots()
      .then(setRoots)
      .catch(() => setRoots([]));
  };

  useEffect(() => {
    if (!bridgeAvailable) return;
    let alive = true;
    refreshRoots();
    window.studyhub?.index
      .getStatus()
      .then((status) => {
        if (alive) setJob(status);
      })
      .catch(() => {
        // 상태 조회 실패 시 idle로 간주
      });
    const unsubscribe = window.studyhub?.index.onProgress((status) => {
      setJob(status);
      if (status.status === 'idle') refreshRoots();
    });
    window.studyhub?.document.getStatus().then((status) => {
      if (alive) setDocumentStatus(status);
    }).catch(() => undefined);
    const unsubscribeDocument = window.studyhub?.document.onProgress((status) => {
      if (alive) setDocumentStatus(status);
    });
    window.studyhub?.document
      .ocrStatus()
      .then((status) => {
        if (alive) setOcrStatus(status);
      })
      .catch(() => undefined);
    const unsubscribeOcr = window.studyhub?.document.onOcrProgress((status) => {
      if (alive) setOcrStatus(status);
    });
    return () => {
      alive = false;
      unsubscribe?.();
      unsubscribeDocument?.();
      unsubscribeOcr?.();
    };
  }, [bridgeAvailable]);

  const onAddFolder = () => {
    const api = window.studyhub?.index;
    if (!api) return;
    setBusy(true);
    api
      .pickFolder()
      .then((result) => {
        if (result.added) {
          toast.success(Strings.index.addedToast);
          refreshRoots();
        } else if (result.reason) {
          toast.error(result.reason);
        }
      })
      .catch(() => toast.error(Strings.index.addFailed))
      .finally(() => setBusy(false));
  };

  const onRescan = (root: IndexedRootDto) => {
    const api = window.studyhub?.index;
    if (!api) return;
    setBusy(true);
    api
      .rescanRoot(root.id)
      .then(() => refreshRoots())
      .catch(() => toast.error(Strings.index.rescanFailed))
      .finally(() => setBusy(false));
  };

  const onRemove = (root: IndexedRootDto) => {
    const api = window.studyhub?.index;
    if (!api) return;
    setBusy(true);
    api
      .removeRoot(root.id)
      .then(() => {
        setRemoveTarget(null);
        toast.success(Strings.index.removedToast);
        refreshRoots();
      })
      .catch(() => toast.error(Strings.index.removeFailed))
      .finally(() => setBusy(false));
  };

  if (!bridgeAvailable) return null;

  const scanning = job?.status === 'scanning' || job?.status === 'paused' || job?.status === 'cancelling';

  return (
    <section
      aria-labelledby="index-title"
      className="settings-section"
    >
      <h2
        id="index-title"
        className="flex items-center gap-2 text-sm font-semibold text-[var(--sh-text)]"
      >
        <FolderSearch className="size-4 text-[var(--sh-text-faint)]" aria-hidden="true" />
        {Strings.index.title}
      </h2>
      <p className="mt-1 text-xs text-[var(--sh-text-muted)]">{Strings.index.description}</p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={onAddFolder} disabled={busy}>
          <FolderPlus className="size-4" aria-hidden="true" />
          {Strings.index.addButton}
        </Button>
      </div>

      {/* 진행 중 작업 */}
      {scanning && job && (
        <div
          role="status"
          aria-live="polite"
          aria-label={Strings.index.scanningAriaLabel}
          className="mt-4 rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface-2)]/50 p-3"
        >
          <div className="flex items-center gap-2 text-xs text-[var(--sh-text)]">
            {job.status === 'paused' ? (
              <Pause className="size-4 text-[var(--sh-warn)]" aria-hidden="true" />
            ) : (
              <Loader2 className="size-4 animate-spin text-[var(--sh-accent)]" aria-hidden="true" />
            )}
            <span className="font-semibold">
              {job.status === 'paused' ? Strings.index.statusPaused : Strings.index.statusScanning}
            </span>
            <span className="text-[var(--sh-text-muted)]">
              {Strings.index.progressFiles(job.processedFiles, job.filesPerSecond)}
            </span>
          </div>
          {/* 불확정 진행률: 전체 수를 알 수 없으므로 펄스 바로 표시 */}
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--sh-surface-2)]">
            <div
              className={cn(
                'h-full w-1/3 rounded-full bg-[var(--sh-accent-solid)] transition-transform duration-500',
                job.status === 'paused' && 'opacity-60',
                'animate-pulse',
              )}
            />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[var(--sh-text-muted)]">
            <span>{formatBytes(job.totalBytes)}</span>
            {job.errorCount > 0 && (
              <span className="inline-flex items-center gap-1 text-[var(--sh-warn)]">
                <FileWarning className="size-3" aria-hidden="true" />
                {Strings.index.errorCount(job.errorCount)}
              </span>
            )}
            {job.skippedCount > 0 && <span>{Strings.index.skippedCount(job.skippedCount)}</span>}
            <span className="ml-auto flex items-center gap-1">
              {job.status === 'paused' ? (
                <Button variant="outline" size="sm" className="h-6 text-[11px]" onClick={() => window.studyhub?.index.resume()}>
                  <Play className="size-3" aria-hidden="true" />
                  {Strings.index.resume}
                </Button>
              ) : (
                <Button variant="outline" size="sm" className="h-6 text-[11px]" onClick={() => window.studyhub?.index.pause()}>
                  <Pause className="size-3" aria-hidden="true" />
                  {Strings.index.pause}
                </Button>
              )}
              <Button variant="ghost" size="sm" className="h-6 text-[11px]" onClick={() => window.studyhub?.index.cancel()}>
                <X className="size-3" aria-hidden="true" />
                {Strings.index.cancelScan}
              </Button>
            </span>
          </div>
        </div>
      )}

      {documentStatus && documentStatus.total > 0 && (
        <section aria-labelledby="document-extraction-title" className="mt-4 rounded-md border border-[var(--sh-border)] p-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="document-extraction-title" className="text-xs font-semibold text-[var(--sh-text)]">
              {Strings.documentExtraction.title}
            </h3>
            {documentStatus.running > 0 && (
              <Button variant="outline" size="sm" className="h-6 text-[11px]" onClick={() => window.studyhub?.document.cancel()}>
                <X className="size-3" aria-hidden="true" />
                {Strings.documentExtraction.cancel}
              </Button>
            )}
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-[var(--sh-text-muted)]">
            {Strings.documentExtraction.description}
          </p>
          <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-[var(--sh-text-muted]">
            {documentStatus.running > 0 && <span>{Strings.documentExtraction.running}…</span>}
            <span>{Strings.documentExtraction.pending(documentStatus.pending)}</span>
            <span>{Strings.documentExtraction.done(documentStatus.done)}</span>
            {documentStatus.failed > 0 && (
              <span className="text-[var(--sh-warn)]">{Strings.documentExtraction.failed(documentStatus.failed)}</span>
            )}
          </div>
          {documentStatus.latestErrors.length > 0 && (
            <div className="mt-3">
              <h4 className="text-[11px] font-semibold text-[var(--sh-text)]">{Strings.documentExtraction.errorsTitle}</h4>
              <ul className="mt-1 flex flex-col gap-1">
                {documentStatus.latestErrors.map((entry) => (
                  <li key={entry.fileId} className="text-[11px] text-[var(--sh-text-muted]">
                    <span className="font-medium text-[var(--sh-text)]">{entry.name}</span>
                    <span> — {entry.message}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* 로컬 OCR 상태 (GOAL-4-3) */}
      {ocrStatus && ocrStatus.total > 0 && (
        <section aria-labelledby="ocr-title" className="mt-4 rounded-md border border-[var(--sh-border)] p-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="ocr-title" className="text-xs font-semibold text-[var(--sh-text)]">
              {Strings.ocr.title}
            </h3>
            {ocrStatus.running > 0 && (
              <Button variant="outline" size="sm" className="h-6 text-[11px]" onClick={() => window.studyhub?.document.ocrCancel()}>
                <X className="size-3" aria-hidden="true" />
                {Strings.ocr.cancel}
              </Button>
            )}
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-[var(--sh-text-muted)]">{Strings.ocr.description}</p>
          <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-[var(--sh-text-muted)]">
            {ocrStatus.running > 0 && <span>{Strings.ocr.running}…</span>}
            {ocrStatus.progress && ocrStatus.progress.pagesTotal > 0 && (
              <span>{Strings.ocr.progress(ocrStatus.progress.pagesDone, ocrStatus.progress.pagesTotal)}</span>
            )}
            <span>{Strings.ocr.pending(ocrStatus.pending)}</span>
            <span>{Strings.ocr.done(ocrStatus.done)}</span>
            {ocrStatus.failed > 0 && (
              <span className="text-[var(--sh-warn)]">{Strings.ocr.failed(ocrStatus.failed)}</span>
            )}
          </div>
          {ocrStatus.latestErrors.length > 0 && (
            <div className="mt-3">
              <h4 className="text-[11px] font-semibold text-[var(--sh-text)]">{Strings.ocr.errorsTitle}</h4>
              <ul className="mt-1 flex flex-col gap-1">
                {ocrStatus.latestErrors.map((entry) => (
                  <li key={entry.fileId} className="text-[11px] text-[var(--sh-text-muted)]">
                    <span className="font-medium text-[var(--sh-text)]">{entry.name}</span>
                    <span> — {entry.message}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* 루트 목록 */}
      {roots === null ? (
        <p className="mt-3 text-xs text-[var(--sh-text-muted)]">{Strings.systemInfo.loading}</p>
      ) : roots.length === 0 ? (
        <p className="mt-3 text-xs text-[var(--sh-text-muted)]">{Strings.index.empty}</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-1.5">
          {roots.map((root) => (
            <li
              key={root.id}
              className="flex items-center gap-2 rounded-md border border-[var(--sh-border)] px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-mono text-xs text-[var(--sh-text)]" title={root.path}>
                  {root.path}
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--sh-text-faint)]">
                  {Strings.index.fileCount(root.fileCount)}
                  {root.totalBytes > 0 && ` · ${formatBytes(root.totalBytes)}`}
                  {root.errorCount > 0 && ` · ${Strings.index.errorCount(root.errorCount)}`}
                  {root.skippedCount > 0 && ` · ${Strings.index.skippedCount(root.skippedCount)}`}
                  {' · '}
                  {root.lastScannedAt ? Strings.index.lastScanned(root.lastScannedAt) : Strings.index.neverScanned}
                </p>
                {root.status === 'interrupted' && (
                  <p className="mt-0.5 text-[11px] font-semibold text-[var(--sh-warn)]">
                    {Strings.index.statusInterrupted}
                  </p>
                )}
                {root.status === 'scanning' && (
                  <p className="mt-0.5 text-[11px] text-[var(--sh-accent)]">{Strings.index.statusScanning}…</p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => onRescan(root)}
                  disabled={busy || scanning}
                  aria-label={`${Strings.index.rescan}: ${root.displayName}`}
                >
                  <FolderSync className="size-4" aria-hidden="true" />
                  <span className="hidden sm:inline">{Strings.index.rescan}</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => setRemoveTarget(root)}
                  disabled={busy}
                  aria-label={`${Strings.index.remove}: ${root.displayName}`}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Separator className="my-4" />

      {/* 제거 확인 다이얼로그 */}
      <Dialog open={removeTarget !== null} onOpenChange={(open) => !open && setRemoveTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{Strings.index.removeConfirmTitle}</DialogTitle>
            <DialogDescription>{Strings.index.removeConfirmBody}</DialogDescription>
          </DialogHeader>
          {removeTarget && (
            <p className="truncate font-mono text-xs text-[var(--sh-text-muted)]" title={removeTarget.path}>
              {removeTarget.path}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoveTarget(null)} disabled={busy}>
              {Strings.index.cancel}
            </Button>
            <Button onClick={() => removeTarget && onRemove(removeTarget)} disabled={busy}>
              {Strings.index.removeConfirmAction}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
