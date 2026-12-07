/**
 * 안전한 마크다운 미리보기 (GOAL-5-3).
 * HTML을 절대 렌더링하지 않고(innerHTML/dangerouslySetInnerHTML 미사용) React 텍스트 노드로만
 * 제목/목록/인용/코드/강조/링크를 처리한다. 링크는 http(s)/mailto만 허용해 javascript:를 차단한다.
 */
import type { ReactNode } from 'react';

function safeHref(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:' ? url.href : null;
  } catch {
    return null;
  }
}

const TOKEN = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;

export function renderInline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(TOKEN)) {
    const at = match.index ?? 0;
    if (at > cursor) out.push(text.slice(cursor, at));
    const token = match[0];
    if (token.startsWith('**')) {
      out.push(<strong key={at}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('*')) {
      out.push(<em key={at}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith('`')) {
      out.push(<code key={at} className="rounded bg-[var(--sh-surface-2)] px-1 py-0.5 font-mono text-[0.9em]">{token.slice(1, -1)}</code>);
    } else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (link) {
        const href = safeHref(link[2]);
        out.push(href
          ? <a key={at} href={href} target="_blank" rel="noopener noreferrer" className="text-[var(--sh-accent)] underline">{link[1]}</a>
          : <span key={at}>{link[1]}(차단된 링크)</span>);
      }
    }
    cursor = at + token.length;
  }
  if (cursor < text.length) out.push(text.slice(cursor));
  return out;
}

export function renderMarkdown(source: string): ReactNode[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let list: ReactNode[] = [];
  let inCode = false;
  let codeLines: string[] = [];

  const flushList = () => {
    if (list.length) {
      blocks.push(<ul key={`ul-${blocks.length}`} className="ml-5 list-disc space-y-0.5">{list}</ul>);
      list = [];
    }
  };
  const flushCode = () => {
    if (inCode) {
      blocks.push(<pre key={`pre-${blocks.length}`} className="overflow-x-auto rounded-md bg-[var(--sh-surface-2)] p-3 text-xs"><code>{codeLines.join('\n')}</code></pre>);
      codeLines = [];
      inCode = false;
    }
  };

  lines.forEach((line, index) => {
    if (line.trim().startsWith('```')) {
      flushList();
      if (inCode) flushCode(); else inCode = true;
      return;
    }
    if (inCode) { codeLines.push(line); return; }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flushList();
      const level = heading[1].length;
      const Tag = `h${Math.min(level, 4)}` as 'h1' | 'h2' | 'h3' | 'h4';
      blocks.push(<Tag key={`h-${index}`} className="mt-3 mb-1 font-semibold text-[var(--sh-text)]">{renderInline(heading[2])}</Tag>);
      return;
    }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      list.push(<li key={`li-${index}`}>{renderInline(bullet[1])}</li>);
      return;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      flushList();
      blocks.push(<blockquote key={`q-${index}`} className="border-l-2 border-[var(--sh-border-strong)] pl-3 text-[var(--sh-text-muted)]">{renderInline(quote[1])}</blockquote>);
      return;
    }
    flushList();
    if (line.trim().length > 0) {
      blocks.push(<p key={`p-${index}`} className="my-1 leading-relaxed">{renderInline(line)}</p>);
    }
  });
  flushList();
  flushCode();
  return blocks;
}
