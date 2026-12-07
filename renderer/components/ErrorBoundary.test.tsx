// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { ErrorBoundary } from './ErrorBoundary';
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Bomb(): never {
  throw new Error('폭발 테스트');
}

describe('ErrorBoundary', () => {
  it('자식이 throw하면 한국어 폴백과 오류 코드를 표시한다', () => {
    // React가 오류를 콘솔에 기록하므로 출력만 억제한다
    vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );

    expect(screen.getByText('화면을 표시하는 중 문제가 발생했습니다')).toBeTruthy();
    expect(screen.getByText(/오류 코드/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeTruthy();
  });

  it('자식이 정상이면 폴백을 렌더링하지 않는다', () => {
    render(
      <ErrorBoundary>
        <div>정상 콘텐츠</div>
      </ErrorBoundary>,
    );
    expect(screen.getByText('정상 콘텐츠')).toBeTruthy();
    expect(screen.queryByText('화면을 표시하는 중 문제가 발생했습니다')).toBeNull();
  });
});
