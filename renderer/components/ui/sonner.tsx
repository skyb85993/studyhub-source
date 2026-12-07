/**
 * StudyHub 토스트 래퍼 — 자체 테마와 토큰을 사용한다.
 * (next-themes 미사용; toast 클라이언트는 sonner)
 */
import { Toaster as SonnerToaster, type ToasterProps } from 'sonner';
import { CheckCircle2, Info, AlertTriangle, XCircle, Loader2 } from 'lucide-react';
import { useTheme } from '@/lib/theme';

const toastIcons: ToasterProps['icons'] = {
  success: <CheckCircle2 className="size-4 text-[var(--sh-ok)]" aria-hidden="true" />,
  info: <Info className="size-4 text-[var(--sh-accent)]" aria-hidden="true" />,
  warning: <AlertTriangle className="size-4 text-[var(--sh-warn)]" aria-hidden="true" />,
  error: <XCircle className="size-4 text-[var(--sh-danger-text)]" aria-hidden="true" />,
  loading: <Loader2 className="size-4 animate-spin text-[var(--sh-accent)]" aria-hidden="true" />,
};

export function Toaster() {
  const { resolved } = useTheme();

  return (
    <SonnerToaster
      theme={resolved}
      position="bottom-right"
      richColors={false}
      icons={toastIcons}
      toastOptions={{
        style: {
          background: 'var(--sh-overlay)',
          color: 'var(--sh-text)',
          border: '1px solid var(--sh-border)',
          borderRadius: 'var(--sh-radius-md)',
          boxShadow: 'var(--sh-shadow-md)',
        },
      }}
    />
  );
}
