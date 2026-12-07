/**
 * Google Calendar 가져온 항목을 기존 `calendar_events` 테이블에 반영 (GOAL-6-3 보완).
 * - source='google-calendar', source_id=안정 외부 ID → 재실행해도 중복 없음
 * - 마지막 동기화 값 스냅샷을 payload._bridge에 저장해 로컬 편집과 원격 변경을 구분
 * - 로컬 편집이 감지되면 덮어쓰지 않고 sync_conflicts에 기록해 기존 충돌 해결 UI를 사용
 */
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';

type AnyRow = Record<string, unknown>;

export type CalendarBridgeResult = { inserted: number; updated: number; conflicts: number; skipped: number };

function parse(raw: string): Record<string, unknown> {
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return {}; }
}

export function upsertGoogleCalendarEvents(db: Database.Database, accountId: string): CalendarBridgeResult {
  const result: CalendarBridgeResult = { inserted: 0, updated: 0, conflicts: 0, skipped: 0 };
  const rows = db.prepare(`SELECT id, external_id, title, payload FROM sync_imports
    WHERE account_id = ? AND kind = 'event' ORDER BY external_id LIMIT 500`).all(accountId) as AnyRow[];
  const now = new Date().toISOString();
  const find = db.prepare("SELECT * FROM calendar_events WHERE source = 'google-calendar' AND source_id = ? AND deleted_at IS NULL ORDER BY created_at LIMIT 1");
  const conflict = db.prepare(`INSERT OR IGNORE INTO sync_conflicts
    (id, account_id, import_id, external_id, local_title, remote_title, remote_payload)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);

  db.transaction(() => {
    for (const row of rows) {
      const externalId = String(row.external_id ?? '');
      const payload = parse(String(row.payload ?? '{}'));
      if (payload.provider !== 'google-calendar' || !externalId) { result.skipped += 1; continue; }
      const startAt = typeof payload.startAt === 'string' ? payload.startAt : null;
      if (!startAt || Number.isNaN(new Date(startAt).getTime())) { result.skipped += 1; continue; }
      const endAt = typeof payload.endAt === 'string' && !Number.isNaN(new Date(payload.endAt).getTime())
        ? payload.endAt : startAt;
      const allDay = payload.allDay === true;
      const recurrence = typeof payload.recurrence === 'string' ? payload.recurrence : null;
      const description = typeof payload.description === 'string' ? payload.description : '';
      const location = typeof payload.location === 'string' ? payload.location : null;
      const mergedDescription = recurrence ? `RRULE:${recurrence}\n\n${description}`.trim() : description;
      const values = {
        title: String(row.title ?? '(제목 없음)').slice(0, 500),
        startsAt: startAt, endsAt: endAt, allDay: allDay,
        description: mergedDescription.slice(0, 10000), location: location ? location.slice(0, 500) : null,
      };
      const existing = find.get(externalId) as AnyRow | undefined;
      const bridge = payload._bridge as Record<string, unknown> | undefined;

      if (!existing) {
        db.prepare(`INSERT INTO calendar_events
          (id, source, source_id, title, starts_at, ends_at, all_day, description, location, created_at, updated_at)
          VALUES (?, 'google-calendar', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          randomUUID(), externalId, values.title, values.startsAt, values.endsAt, values.allDay ? 1 : 0,
          values.description, values.location, now, now,
        );
        const nextPayload = { ...payload, _bridge: values };
        db.prepare('UPDATE sync_imports SET payload = ? WHERE id = ?').run(JSON.stringify(nextPayload), row.id);
        result.inserted += 1;
        continue;
      }

      const current = {
        title: String(existing.title ?? ''), startsAt: String(existing.starts_at ?? ''),
        endsAt: String(existing.ends_at ?? ''), allDay: Number(existing.all_day ?? 0) === 1,
        description: String(existing.description ?? ''), location: existing.location === null ? null : String(existing.location),
      };
      const matchesLastSync = bridge &&
        bridge.title === current.title && bridge.startsAt === current.startsAt &&
        bridge.endsAt === current.endsAt && bridge.allDay === current.allDay &&
        bridge.description === current.description && bridge.location === current.location;
      if (bridge && !matchesLastSync) {
        conflict.run(randomUUID(), accountId, String(row.id), externalId, current.title, values.title, JSON.stringify(payload));
        result.conflicts += 1;
        continue;
      }
      if (current.title === values.title && current.startsAt === values.startsAt && current.endsAt === values.endsAt &&
          current.allDay === values.allDay && current.description === values.description && current.location === values.location) {
        result.skipped += 1;
        continue;
      }
      db.prepare(`UPDATE calendar_events SET title = ?, starts_at = ?, ends_at = ?, all_day = ?, description = ?, location = ?, updated_at = ?
        WHERE id = ?`).run(values.title, values.startsAt, values.endsAt, values.allDay ? 1 : 0, values.description, values.location, now, existing.id);
      const nextPayload = { ...payload, _bridge: values };
      db.prepare('UPDATE sync_imports SET payload = ? WHERE id = ?').run(JSON.stringify(nextPayload), row.id);
      result.updated += 1;
    }
  })();
  return result;
}
