import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSessionMarkerStore } from './session-state';

describe('session marker (main/session-state)', () => {
  let dir: string;
  let filePath: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'studyhub-sessiontest-'));
    filePath = join(dir, 'session-state.json');
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('첫 실행은 비정상 종료가 아니다', () => {
    const marker = createSessionMarkerStore({ filePath });
    expect(marker.begin()).toEqual({ abnormal: false });
  });

  it('정상 종료 없이 다시 시작하면 비정상 종료로 감지한다', () => {
    const first = createSessionMarkerStore({ filePath });
    first.begin();
    // end() 없이 프로세스가 사라진 상황을 시뮬레이션
    const second = createSessionMarkerStore({ filePath });
    const state = second.begin();
    expect(state.abnormal).toBe(true);
    expect(state.at).toBeDefined();
  });

  it('end() 후 재시작하면 비정상 종료가 아니다', () => {
    const first = createSessionMarkerStore({ filePath });
    first.begin();
    first.end();
    const second = createSessionMarkerStore({ filePath });
    expect(second.begin()).toEqual({ abnormal: false });
  });

  it('acknowledge() 후 재시작하면 배너가 다시 표시되지 않는다', () => {
    const first = createSessionMarkerStore({ filePath });
    first.begin();
    const second = createSessionMarkerStore({ filePath });
    expect(second.begin().abnormal).toBe(true);
    second.acknowledge();
    const third = createSessionMarkerStore({ filePath });
    expect(third.begin()).toEqual({ abnormal: false });
  });

  it('손상된 marker 파일도 비정상 종료로 간주한다 (안전한 쪽)', () => {
    writeFileSync(filePath, 'not-json{{{');
    const marker = createSessionMarkerStore({ filePath });
    expect(marker.begin().abnormal).toBe(true);
  });

  it('marker는 running/clean 플래그를 가진 JSON이다', () => {
    const marker = createSessionMarkerStore({ filePath });
    marker.begin();
    const running = JSON.parse(readFileSync(filePath, 'utf8')) as { running: boolean };
    expect(running.running).toBe(true);
    marker.end();
    const clean = JSON.parse(readFileSync(filePath, 'utf8')) as { running: boolean };
    expect(clean.running).toBe(false);
    expect(existsSync(filePath)).toBe(true);
  });
});
