// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { CalendarScreen } from './CalendarScreen';

// 월 경계(예: 12월 1일)에 테스트가 깨지지 않도록 현재 달의 24일에 고정한다.
const now = new Date();
const startsAt = new Date(now.getFullYear(), now.getMonth(), 24, 10, 0, 0);
const googleEvent = {
  id: 'cal-event-1', source: 'google-calendar', sourceId: 'cal-a:e1',
  title: '구글에서 가져온 시험', startsAt: startsAt.toISOString(),
  endsAt: new Date(startsAt.getTime() + 60 * 60 * 1000).toISOString(), allDay: false,
  refKind: null, refId: null, description: 'RRULE:FREQ=WEEKLY;COUNT=3',
  location: '강의실', color: null, remindMinutes: 0,
  createdAt: now.toISOString(), updatedAt: now.toISOString(), deletedAt: null,
};

function installBridge() {
  window.studyhub = {
    learn: {
      listCourses: () => Promise.resolve({ items: [] }),
      listCalendarEvents: () => Promise.resolve({ items: [googleEvent] }),
      listTasks: () => Promise.resolve({ items: [] }),
      listExams: () => Promise.resolve({ items: [] }),
      getCalendarEvent: () => Promise.resolve(googleEvent),
      updateCalendarEvent: () => Promise.resolve(),
      deleteCalendarEvent: () => Promise.resolve(),
      createCalendarEvent: () => Promise.resolve(googleEvent),
    },
  } as unknown as NonNullable<typeof window.studyhub>;
}

describe('캘린더 화면의 Google 가져오기 표시', () => {
  afterEach(() => cleanup());

  it('calendar_events의 google-calendar 이벤트가 월 보기에 표시된다', async () => {
    installBridge();
    await act(async () => { render(<CalendarScreen />); });
    expect(await screen.findByText('구글에서 가져온 시험')).toBeTruthy();
    expect(screen.getByText(new RegExp(`${now.getMonth() + 1}월`))).toBeTruthy();
  });
});
