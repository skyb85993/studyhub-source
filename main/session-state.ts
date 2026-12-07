/**
 * 비정상 종료 감지 (SPEC-PERF-008).
 * - 앱 시작 시 marker(userData/session-state.json)가 "running"이면 이전 세션이 비정상 종료된 것.
 * - 정상 종료(before-quit)에는 marker를 "clean"으로 덮어쓴다.
 * - 손상된 marker는 비정상 종료로 간주하되, ack 시 정상 marker로 재작성한다 (루프 없음).
 */
import { existsSync, readFileSync, renameSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export type LastExitState = {
  /** true = 이전 세션이 비정상 종료됨 (복구 배너 표시 근거) */
  abnormal: boolean;
  /** 이전 세션이 시작된 시각 (ISO), 알 수 없으면 undefined */
  at?: string;
};

export type SessionMarkerStore = {
  /** 세션 시작. 비정상 종료 감지 결과를 반환하고 marker를 running으로 기록한다 */
  begin(): LastExitState;
  /** 정상 종료. marker를 clean으로 기록한다 */
  end(): void;
  /** 사용자가 복구 배너를 확인함 (end와 동일하지만 의미상 분리) */
  acknowledge(): void;
  readonly filePath: string;
};

type Marker = { running: boolean; at: string; pid: number };

export function createSessionMarkerStore(options: { filePath: string }): SessionMarkerStore {
  const { filePath } = options;

  const read = (): Marker | null => {
    if (!existsSync(filePath)) return null;
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as unknown;
      if (typeof parsed !== 'object' || parsed === null) return null;
      const record = parsed as Record<string, unknown>;
      if (typeof record.running !== 'boolean') return null;
      const at = typeof record.at === 'string' ? record.at : new Date(0).toISOString();
      const pid = typeof record.pid === 'number' ? record.pid : 0;
      return { running: record.running, at, pid };
    } catch {
      // 손상된 marker: 비정상 종료로 간주 (안전한 쪽)
      return { running: true, at: new Date(0).toISOString(), pid: 0 };
    }
  };

  const write = (marker: Marker): void => {
    try {
      mkdirSync(join(filePath, '..'), { recursive: true });
      const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
      writeFileSync(tmp, JSON.stringify(marker), { encoding: 'utf8', mode: 0o600 });
      renameSync(tmp, filePath);
    } catch (error) {
      console.warn('[StudyHub] 세션 marker를 저장하지 못했습니다.', error);
    }
  };

  return {
    filePath,
    begin() {
      const previous = read();
      const abnormal = previous !== null && previous.running === true;
      write({ running: true, at: new Date().toISOString(), pid: process.pid });
      return abnormal ? { abnormal: true, at: previous.at } : { abnormal: false };
    },
    end() {
      write({ running: false, at: new Date().toISOString(), pid: process.pid });
    },
    acknowledge() {
      write({ running: false, at: new Date().toISOString(), pid: process.pid });
    },
  };
}
