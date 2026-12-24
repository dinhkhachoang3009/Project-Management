import { describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { TaskCard } from '../task-card';
import type { Task } from '@/types';

vi.mock('@/provider/auth-context', () => ({
  useAuth: () => ({
    user: { _id: 'user-1', name: 'Test User', email: 'test@example.com' },
  }),
}));

vi.mock('@/hooks/use-task', () => ({
  useUpdateTaskStatus: () => ({ mutate: vi.fn(), isPending: false }),
}));

const mkTask = (assignees: { _id: string; name: string }[]) =>
  ({
    _id: 't1',
    title: 'Task One',
    description: '',
    status: 'To Do',
    priority: 'Medium',
    project: 'p1',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    isArchived: false,
    assignees,
    subtasks: [],
  }) as unknown as Task;

const renderCard = (props: {
  task: Task;
  readOnly?: boolean;
  projectRole?: string | null;
}) =>
  render(
    <MemoryRouter initialEntries={['/workspaces/ws1/projects/p1']}>
      <Routes>
        <Route
          path="/workspaces/:workspaceId/projects/:projectId"
          element={<TaskCard {...props} />}
        />
      </Routes>
    </MemoryRouter>
  );

const mkAssignee = (userId: string) => ({ _id: userId, name: userId });

// Batch 3 Task B: one-click status buttons on the card are gated per-task —
// the backend (Batch 3 Task A) 403s PUT /tasks/:id/status unless the caller
// is a project manager or a contributor who is an assignee of THIS task.
describe('TaskCard — one-click status buttons (Batch 3 Task A mirror)', () => {
  test('project manager sees the status buttons on every task', () => {
    renderCard({ task: mkTask([mkAssignee('user-2')]), projectRole: 'manager' });

    expect(screen.queryByTitle('Mark as In Progress')).toBeInTheDocument();
    expect(screen.queryByTitle('Mark as Done')).toBeInTheDocument();
  });

  test('project contributor who is an assignee sees the status buttons', () => {
    renderCard({
      task: mkTask([mkAssignee('user-2'), mkAssignee('user-1')]),
      projectRole: 'contributor',
    });

    expect(screen.queryByTitle('Mark as In Progress')).toBeInTheDocument();
  });

  test('project contributor who is NOT an assignee does not see the status buttons', () => {
    renderCard({
      task: mkTask([mkAssignee('user-2')]),
      projectRole: 'contributor',
    });

    expect(screen.queryByTitle('Mark as In Progress')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Mark as Done')).not.toBeInTheDocument();
  });

  test('contributor with no task assignees does not see the status buttons', () => {
    renderCard({ task: mkTask([]), projectRole: 'contributor' });

    expect(screen.queryByTitle('Mark as In Progress')).not.toBeInTheDocument();
  });

  test('no project role (plain ws member / ws admin observer) sees no status buttons', () => {
    renderCard({ task: mkTask([mkAssignee('user-1')]), projectRole: null });

    expect(screen.queryByTitle('Mark as In Progress')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Mark as Done')).not.toBeInTheDocument();
  });

  test('explicit readOnly still hides the status buttons even for a manager', () => {
    renderCard({
      task: mkTask([]),
      projectRole: 'manager',
      readOnly: true,
    });

    expect(screen.queryByTitle('Mark as In Progress')).not.toBeInTheDocument();
  });
});
