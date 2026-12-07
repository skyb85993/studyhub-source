// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { NotesScreen } from './NotesScreen';

const note = {
  id: 'n1', courseId: null, folderId: null, title: '선형대수 노트',
  contentMd: '# 고윳값\n\n내용', bookmarked: false, tags: ['시험'],
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', deletedAt: null,
};

function bridge() {
  const learn = window.studyhub?.learn as unknown as Record<string, unknown>;
  return learn;
}

function installBridge() {
  const empty = () => Promise.resolve({ items: [] });
  const learn = {
    listNotes: vi.fn(empty), listFolders: vi.fn(empty), listCourses: vi.fn(empty),
    listMistakes: vi.fn(empty), listLinks: vi.fn(empty), listTasks: vi.fn(empty),
    listExams: vi.fn(empty), listNoteTags: vi.fn(empty),
    updateNote: vi.fn(() => Promise.resolve()),
    getCourseProgress: vi.fn(() => Promise.resolve({
      courseId: 'c', lecturesTotal: 0, lecturesWithMaterials: 0, tasksTotal: 0, tasksDone: 0,
      examsTotal: 0, examPrepTotal: 0, examPrepDone: 0, mistakesTotal: 0, mistakesDone: 0,
    })),
  };
  window.studyhub = { learn } as unknown as NonNullable<typeof window.studyhub>;
}

describe('노트 화면', () => {
  afterEach(() => { cleanup(); });

  it('노트·오답·연결 탭과 실제 데이터가 표시된다', async () => {
    installBridge();
    const learn = bridge()!;
    learn.listNotes = vi.fn(() => Promise.resolve({ items: [note] }));
    learn.getCourseProgress = vi.fn(() => Promise.resolve({
      courseId: 'c', lecturesTotal: 2, lecturesWithMaterials: 1,
      tasksTotal: 4, tasksDone: 2, examsTotal: 1, examPrepTotal: 3,
      examPrepDone: 1, mistakesTotal: 2, mistakesDone: 1,
    }));
    await act(async () => { render(<NotesScreen initialTab="notes" />); });
    expect(screen.getByRole('heading', { name: '학습 노트' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '새 노트' })).toBeTruthy();
    await act(async () => { (await screen.findByText('선형대수 노트')).click(); });
    expect(screen.getByLabelText('마크다운 편집')).toBeTruthy();
    expect(screen.getByLabelText('마크다운 미리보기')).toBeTruthy();
    await act(async () => { screen.getByRole('button', { name: /연결·진도/ }).click(); });
    expect(screen.getByText('엔티티 연결')).toBeTruthy();
    expect(screen.getByText('과목 진도')).toBeTruthy();
  });

  it('오답 탭에는 복습 안내와 추가 동작이 있다', async () => {
    installBridge();
    await act(async () => { render(<NotesScreen initialTab="mistakes" />); });
    expect(screen.getByRole('button', { name: /오답 추가/ })).toBeTruthy();
    expect(screen.getByText('등록된 오답이 없습니다.')).toBeTruthy();
  });
});
