// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { renderMarkdown } from './markdown';

describe('안전한 마크다운 미리보기', () => {
  it('기본 문법을 렌더링한다', () => {
    render(<div>{renderMarkdown('# 제목\n\n- 항목 **굵게**\n\n`코드`')}</div>);
    expect(screen.getByText('제목').tagName).toBe('H1');
    expect(screen.getByText(/항목/)).toBeTruthy();
    expect(screen.getByText('코드').tagName).toBe('CODE');
  });

  it('HTTP 링크만 허용하고 javascript: 링크는 차단한다', () => {
    render(<div>{renderMarkdown('[안전](https://example.com)\n\n[위험](javascript:alert(1))')}</div>);
    expect(screen.getByText('안전').getAttribute('href')).toBe('https://example.com/');
    expect(screen.getByText(/위험/).tagName).toBe('SPAN');
    expect(document.querySelector('a[href^="javascript:"]')).toBeNull();
  });

  it('원시 HTML은 실행되지 않고 텍스트로 표시된다', () => {
    const { container } = render(<div>{renderMarkdown('<img src=x onerror=alert(1)> <script>alert(2)</script>')}</div>);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>');
  });
});
