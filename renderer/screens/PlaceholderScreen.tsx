/**
 * 아직 구현되지 않은 화면의 정직한 자리표시자.
 * 구현 예정 단계(Phase)를 안내하고, 모든 컨트롤은 실제 동작한다.
 */
import { type LucideIcon, Hammer } from 'lucide-react';
import { Strings } from '@/lib/strings';

export function PlaceholderScreen({
  title,
  description,
  phase,
  icon: Icon = Hammer,
}: {
  title: string;
  description?: string;
  phase?: string;
  icon?: LucideIcon;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
      <Icon className="size-12 text-[var(--sh-text-faint)]" aria-hidden="true" />
      <div>
        <h1 className="text-lg font-bold text-[var(--sh-text)]">{title}</h1>
        <p className="mt-1.5 text-sm text-[var(--sh-text-muted)]">
          {Strings.screens.comingSoonDescription}
          {phase && <> ({phase})</>}
        </p>
        {description && (
          <p className="mt-1 text-xs text-[var(--sh-text-faint)]">{description}</p>
        )}
      </div>
    </div>
  );
}
