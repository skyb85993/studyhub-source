import { StrictMode, Suspense, useEffect, useState, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { ThemeProvider } from '@/lib/theme';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/sonner';
import { Spinner } from '@/components/ui/spinner';
import App from './App';
import { WorkspaceProvider } from '@/lib/workspace';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import './styles.css';

// 쇼케이스(개발 도구)는 초기 번들에서 분리한다.
const Showcase = lazy(() => import('./Showcase'));

function useHashRoute(): string {
  const [hash, setHash] = useState(() => window.location.hash || '#/');
  useEffect(() => {
    const onHashChange = () => setHash(window.location.hash || '#/');
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  return hash;
}

function Root() {
  const hash = useHashRoute();
  const route = hash.startsWith('#/showcase') ? 'showcase' : 'app';
  if (route === 'showcase') {
    return (
      <Suspense
        fallback={
          <div className="flex min-h-[40vh] items-center justify-center p-10">
            <Spinner className="size-5" />
          </div>
        }
      >
        <Showcase />
      </Suspense>
    );
  }
  return <App />;
}

const container = document.getElementById('root');
if (!container) {
  throw new Error('루트 컨테이너(#root)를 찾을 수 없습니다.');
}

createRoot(container).render(
  <StrictMode>
    <ThemeProvider>
      <WorkspaceProvider>
        <TooltipProvider delayDuration={300}>
          <ErrorBoundary>
            <Root />
          </ErrorBoundary>
          <Toaster />
        </TooltipProvider>
      </WorkspaceProvider>
    </ThemeProvider>
  </StrictMode>,
);
