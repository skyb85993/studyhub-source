/**
 * 이전 세션의 비정상 종료를 감지하면 표시하는 복구 안내 배너 (SPEC-PERF-008).
 * 데이터는 WAL/복구 경로로 보호되므로 안내만 제공하고, 자동 복구/재시작 루프는 만들지 않는다.
 */
import { useEffect, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { Strings } from '@/lib/strings';
import { Button } from '@/components/ui/button';

export function RecoveryBanner() {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    let alive = true;
    window.studyhub?.app
      .getLastExit()
      .then((state) => {
        if (alive) setShown(state.abnormal);
      })
      .catch(() => {
        // 조회 실패 시 배너를 표시하지 않는다 (오탐 방지)
      });
    return () => {
      alive = false;
    };
  }, []);

  if (!shown) return null;

  const acknowledge = () => {
    void window.studyhub?.app.ackRecovery().catch(() => {
      // 확인 실패는 치명적이지 않음
    });
    setShown(false);
  };

  return (
    <div
      role="alert"
      aria-label={Strings.recovery.ariaLabel}
      className="flex items-center gap-2 border-b border-[var(--sh-warn)]/40 bg-[var(--sh-warn)]/10 px-3 py-1.5 text-xs"
    >
      <TriangleAlert className="size-4 shrink-0 text-[var(--sh-warn)]" aria-hidden="true" />
      <p className="min-w-0 flex-1 leading-snug text-[var(--sh-text)]">
        <span className="font-semibold">{Strings.recovery.title}</span>{' '}
        <span className="text-[var(--sh-text-muted)]">{Strings.recovery.description}</span>
      </p>
      <Button variant="ghost" size="sm" className="h-7 shrink-0 px-2 text-xs" onClick={acknowledge}>
        {Strings.recovery.dismiss}
      </Button>
    </div>
  );
}
