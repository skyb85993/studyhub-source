// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { WorkspaceProvider } from '@/lib/workspace';
import { DashboardScreen } from './DashboardScreen';

const snapshot = {
  generatedAt: '2026-06-15T12:00:00.000Z',
  tasks: {
    today: [{
      id: 'task1', title: '오늘 과제', courseId: 'c', courseName: '자료구조',
      priority: 'high' as const, status: 'todo' as const, dueAt: '2026-06-15T10:00:00.000Z',
      recurrence: 'none' as const,
    }],
    upcoming: [{
      id: 'task2', title: '내일 과제', courseId: 'c', courseName: '자료구조',
      priority: 'normal' as const, status: 'todo' as const, dueAt: '2026-06-16T10:00:00.000Z',
      recurrence: 'none' as const,
    }],
    overdue: [{
      id: 'task3', title: '지난 과제', courseId: 'c', courseName: '자료구조',
      priority: 'low' as const, status: 'todo' as const, dueAt: '2026-06-13T10:00:00.000Z',
      recurrence: 'none' as const,
    }],
  },
  exams: {
    upcoming: [{
      id: 'exam1', title: '중간고사', courseId: 'c', courseName: '자료구조',
      heldAt: '2026-06-17T10:00:00.000Z', place: null, dDay: 2, prepDone: 1, prepTotal: 2,
    }],
    pastCount: 1,
  },
  events: [{
    key: 'event-e1', kind: 'event' as const, id: 'e1', title: '스터디 모임',
    startAt: '2026-06-16T14:00:00.000Z', endAt: '2026-06-16T15:00:00.000Z',
    allDay: false, courseName: null,
  }],
  progress: [{
    courseId: 'c', name: '자료구조', color: null, lecturesTotal: 4, lecturesWithMaterials: 2,
    tasksTotal: 3, tasksDone: 1, examsTotal: 1, examPrepTotal: 2, examPrepDone: 1,
    mistakesTotal: 2, mistakesDone: 1,
  }],
  recent: {
    notes: [{ id: 'n1', title: '최근 노트', updatedAt: '2026-06-15T09:00:00.000Z' }],
    documents: [{ fileId: 7, name: '자료.pdf', ext: '.pdf', ordinal: 2, openedAt: '2026-06-15T08:00:00.000Z' }],
  },
  counts: { todayTasks: 1, overdueTasks: 1, upcomingExams: 1, eventsThisWeek: 1 },
};

function installBridge() {
  const get = vi.fn(() => Promise.resolve(snapshot));
  const setTaskStatus = vi.fn(() => Promise.resolve(null));
  window.studyhub = {
    dashboard: { get },
    learn: { setTaskStatus },
  } as unknown as NonNullable<typeof window.studyhub>;
  return { get, setTaskStatus };
}

describe('실데이터 대시보드', () => {
  afterEach(() => { cleanup(); });

  it('위젯이 스냅샷의 실데이터를 표시한다', async () => {
    installBridge();
    await act(async () => {
      render(<WorkspaceProvider><DashboardScreen onOpenPalette={() => undefined} /></WorkspaceProvider>);
    });
    expect(await screen.findByText('오늘 과제')).toBeTruthy();
    expect(screen.getByText('자료구조 · 할 일 · 높음', { exact: false })).toBeTruthy();
    expect(screen.getByText('기한 초과 1건')).toBeTruthy();
    expect(screen.getByText('중간고사')).toBeTruthy();
    expect(screen.getByText('D-2')).toBeTruthy();
    expect(screen.getByText('스터디 모임')).toBeTruthy();
    expect(screen.getByText('할 일 1/3')).toBeTruthy();
    expect(screen.getByText('최근 노트')).toBeTruthy();
    expect(screen.getByText('자료.pdf')).toBeTruthy();
  });

  it('완료 클릭과 갱신 이벤트가 실제 데이터를 다시 불러온다', async () => {
    const { get, setTaskStatus } = installBridge();
    await act(async () => {
      render(<WorkspaceProvider><DashboardScreen onOpenPalette={() => undefined} /></WorkspaceProvider>);
    });
    await screen.findByText('오늘 과제');
    await act(async () => { screen.getByRole('button', { name: '오늘 과제 완료' }).click(); });
    expect(setTaskStatus).toHaveBeenCalledWith('task1', 'done');
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(1));
    const before = get.mock.calls.length;
    await act(async () => { window.dispatchEvent(new Event('studyhub:dashboard-refresh')); });
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(before));
  });

  it('위젯 편집 도구를 편집 모드에서 제공하고 숨긴 위젯을 복원한다', async () => {
    installBridge();
    await act(async () => {
      render(<WorkspaceProvider><DashboardScreen onOpenPalette={() => undefined} /></WorkspaceProvider>);
    });
    await screen.findByText('오늘 과제');
    expect(screen.queryByRole('button', { name: '오늘의 할 일 위젯 숨기기' })).toBeNull();

    const edit = screen.getByRole('button', { name: '레이아웃 편집' });
    await act(async () => { edit.click(); });
    expect(edit.getAttribute('aria-pressed')).toBe('true');
    await act(async () => { screen.getByRole('button', { name: '오늘의 할 일 위젯 숨기기' }).click(); });
    expect(screen.queryByText('오늘 과제')).toBeNull();

    await act(async () => { screen.getByRole('button', { name: '오늘의 할 일 위젯 복원' }).click(); });
    expect(screen.getByText('오늘 과제')).toBeTruthy();
    await act(async () => { edit.click(); });
    expect(screen.queryByRole('button', { name: '오늘의 할 일 위젯 숨기기' })).toBeNull();
  });

  it('빈 스냅샷에서는 플레이스홀더 대신 빈 상태 문구를 표시한다', async () => {
    const { get } = installBridge();
    get.mockImplementation(() => Promise.resolve({
      ...snapshot,
      tasks: { today: [], upcoming: [], overdue: [] },
      exams: { upcoming: [], pastCount: 0 },
      events: [], progress: [], recent: { notes: [], documents: [] },
      counts: { todayTasks: 0, overdueTasks: 0, upcomingExams: 0, eventsThisWeek: 0 },
    }));
    await act(async () => {
      render(<WorkspaceProvider><DashboardScreen onOpenPalette={() => undefined} /></WorkspaceProvider>);
    });
    expect(await screen.findByText('오늘 마감인 할 일이 없습니다.')).toBeTruthy();
    expect(screen.getByText('예정된 시험이 없습니다.')).toBeTruthy();
    expect(screen.getAllByText(/이번 주 일정이 없습니다|최근 노트·문서가 없습니다|활성 과목이 없습니다/)).toHaveLength(3);
  });
});
