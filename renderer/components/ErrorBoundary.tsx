/**
 * 렌더러 오류 경계. 컴포넌트 트리의 렌더링 오류를 잡아
 * 전체 화면 대신 한국어 안내 + 다시 시도 버튼을 보여준다.
 */
import { Component, type ReactNode } from 'react';
import { OctagonAlert } from 'lucide-react';
import { Strings } from '@/lib/strings';
import { Button } from '@/components/ui/button';

type Props = { children: ReactNode };
type State = { errorId: string | null };

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { errorId: null };

  static getDerivedStateFromError(): State {
    return { errorId: crypto.randomUUID().replace(/-/g, '').slice(0, 12) };
  }

  override render(): ReactNode {
    if (!this.state.errorId) return this.props.children;
    return (
      <div
        role="alert"
        className="flex h-full flex-col items-center justify-center gap-4 bg-[var(--sh-bg)] p-8 text-center"
      >
        <OctagonAlert className="size-12 text-[var(--sh-danger-text)]" aria-hidden="true" />
        <div className="max-w-md">
          <h1 className="text-lg font-bold text-[var(--sh-text)]">{Strings.errorBoundary.title}</h1>
          <p className="mt-2 text-sm text-[var(--sh-text-muted)]">{Strings.errorBoundary.body}</p>
          <p className="mt-2 font-mono text-xs text-[var(--sh-text-faint)]">
            {Strings.errorBoundary.codeLabel}: {this.state.errorId}
          </p>
        </div>
        <Button variant="outline" onClick={() => window.location.reload()}>
          {Strings.errorBoundary.retry}
        </Button>
      </div>
    );
  }
}
