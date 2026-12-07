/**
 * 로컬 리마인더 스케줄러 (GOAL-5-2).
 * 주기적으로 발화 대상 리마인더를 계산해 Electron(Windows) 알림으로 표시한다.
 * - 이미 발화한 키는 메모리 집합으로 걸러 중복 알림을 방지한다.
 * - 시작 시 과거(이미 지난) 발화 시점은 건너뛰어 재시작 후 중복 알림을 막는다.
 * - 알림 클릭 시 해당 화면(과제/시험/캘린더)으로 이동한다.
 * - notificationsEnabled 설정이 꺼져 있으면 발화하지 않는다.
 * 앱이 종료된 동안의 알림은 보장하지 않는다(로컬 인앱 스케줄러).
 */
import { Notification } from 'electron';
import type Database from 'better-sqlite3';
import { computeDueReminders, type CalendarReminder } from './reminder';

export type ReminderSchedulerDeps = {
  getDb: () => Database.Database;
  getNotificationsEnabled: () => boolean;
  getQuietHours?: () => { enabled: boolean; start: string; end: string };
  onNavigate: (route: CalendarReminder['route'], sourceId: string) => void;
  logger: { info: (code: string, message: string) => void; warn: (code: string, message: string) => void };
};

export type ReminderScheduler = {
  start: () => void;
  stop: () => void;
  /** 편집/완료/삭제 후 즉시 재평가 (다음 주기까지 기다리지 않음) */
  refresh: () => void;
  /** 테스트/검증용: 알림 클릭과 동일한 이동 경로를 실행한다. */
  fireTest?: (route: CalendarReminder['route'], sourceId: string) => void;
};

const POLL_INTERVAL_MS = 30_000;

export function createReminderScheduler(deps: ReminderSchedulerDeps): ReminderScheduler {
  const firedKeys = new Set<string>();
  let timer: NodeJS.Timeout | null = null;
  let started = false;
  // 시작 시점 이전의 발화 시점은 건너뛴다 (재시작 후 과거 알림 중복 방지)
  let skipBeforeMs = 0;

  const fire = (reminder: CalendarReminder) => {
    firedKeys.add(reminder.key);
    if (!Notification.isSupported()) {
      deps.logger.warn('REMINDER_UNSUPPORTED', '이 환경에서는 시스템 알림을 지원하지 않습니다.');
      return;
    }
    const kindLabel = reminder.sourceKind === 'task' ? '과제 마감' : reminder.sourceKind === 'exam' ? '시험' : '일정';
    const notification = new Notification({
      title: `${kindLabel} 알림 — ${reminder.title}`,
      body: `${new Date(reminder.targetAt).toLocaleString('ko-KR')} 예정`,
      silent: false,
    });
    notification.on('click', () => {
      const clickStartedAt = Date.now();
      deps.onNavigate(reminder.route, reminder.sourceId);
      deps.logger.info('REMINDER_NAV_LATENCY', `알림 클릭 후 이동 요청까지 ${Date.now() - clickStartedAt}ms`);
    });
    notification.show();
    deps.logger.info('REMINDER_FIRED', `리마인더 발화: ${reminder.sourceKind} ${reminder.sourceId}`);
  };

  const inQuietHours = (now: Date): boolean => {
    const q = deps.getQuietHours?.() ?? { enabled: false, start: '00:00', end: '00:00' };
    if (!q.enabled) return false;
    const [sh, sm] = q.start.split(':').map(Number);
    const [eh, em] = q.end.split(':').map(Number);
    const minutes = now.getHours() * 60 + now.getMinutes();
    const start = sh * 60 + sm;
    const end = eh * 60 + em;
    if (start <= end) return minutes >= start && minutes < end;
    return minutes >= start || minutes < end;
  };

  const tick = () => {
    if (!deps.getNotificationsEnabled()) return;
    let db: Database.Database;
    try {
      db = deps.getDb();
    } catch {
      return; // DB 미준비 시 건너뜀
    }
    const now = new Date();
    const due = computeDueReminders(db, now, firedKeys);
    const quiet = inQuietHours(now);
    for (const reminder of due) {
      // 시작 시점 이전에 이미 발화 시점이 지난 항목은 재시작 중복 방지를 위해 건너뜀
      if (new Date(reminder.fireAt).getTime() < skipBeforeMs) {
        firedKeys.add(reminder.key);
        continue;
      }
      if (quiet) continue;
      fire(reminder);
    }
  };

  return {
    start() {
      if (started) return;
      started = true;
      skipBeforeMs = Date.now();
      // 시작 직후 1회 평가하되 과거 항목은 skipBeforeMs로 걸러진다
      timer = setInterval(tick, POLL_INTERVAL_MS);
      deps.logger.info('REMINDER_SCHEDULER', '리마인더 스케줄러 시작');
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      started = false;
    },
    refresh() {
      if (started) tick();
    },
    fireTest(route, sourceId) {
      deps.onNavigate(route, sourceId);
    },
  };
}