import { describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import ProjectDetails from '../project-details';

const { projectTasksMock, workspaceDetailsMock } = vi.hoisted(() => ({
  projectTasksMock: vi.fn(),
  workspaceDetailsMock: vi.fn(),
}));

vi.mock('@/provider/auth-context', () => ({
  useAuth: () => ({
    user: { _id: 'user-1', name: 'Test User', email: 'test@example.com' },
  }),
}));

vi.mock('@/hooks/use-task', () => ({
  useProjectTasksQuery: () => projectTasksMock(),
  useUpdateTaskStatus: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock('@/hooks/use-workspace', () => ({
  useGetWorkspaceDetailsQuery: () => workspaceDetailsMock(),
}));

vi.mock('@/components/project/edit-project-dialog', () => ({
  EditProjectDialog: () => null,
}));

vi.mock('@/components/task/create-task-dialog', () => ({
  CreateTaskDialog: () => null,
}));

const mkMember = (userId: string, role: string) => ({
  user: { _id: userId, name: userId, email: `${userId}@x.com` },
  role,
});

const mkTask = (id: string, title: string) => ({
  _id: id,
  title,
  status: 'To Do',
  priority: 'Medium',
  project: 'p1',
});

const renderProjectDetails = () =>
  render(
    <MemoryRouter initialEntries={['/workspaces/ws1/projects/p1']}>
      <Routes>
        <Route
          path="/workspaces/:workspaceId/projects/:projectId"
          element={<ProjectDetails />}
        />
      </Routes>
    </MemoryRouter>
  );

const setup = ({
  projectMembers,
  workspaceRole,
}: {
  projectMembers?: { user: { _id: string }; role: string }[];
  workspaceRole?: string | null;
}) => {
  projectTasksMock.mockReturnValue({
    data: {
      tasks: [mkTask('task-1', 'Task One')],
      project: { _id: 'p1', title: 'Project One', members: projectMembers },
    },
    isLoading: false,
  });
  workspaceDetailsMock.mockReturnValue(
    workspaceRole === undefined
      ? { data: undefined, isLoading: false }
      : {
          data: {
            _id: 'ws1',
            members: [{ user: { _id: 'user-1' }, role: workspaceRole }],
          },
          isLoading: false,
        }
  );
};

describe('ProjectDetails — non-member read-only board (Permission Model v2, Task 5)', () => {
  test('renders the task board with no edit affordances for a plain workspace member who is not a project member', () => {
    setup({ projectMembers: [mkMember('user-2', 'manager')], workspaceRole: 'member' });
    renderProjectDetails();

    // board is visible and read-only
    expect(screen.getByText('Project One')).toBeInTheDocument();
    expect(screen.getByText('Task One')).toBeInTheDocument();
    expect(screen.queryByTitle('Mark as To Do')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Mark as In Progress')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Mark as Done')).not.toBeInTheDocument();

    // edit affordances hidden
    expect(screen.queryByRole('button', { name: 'Add Task' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Edit project' })
    ).not.toBeInTheDocument();
  });

  test('keeps the board read-only when the workspace details cannot be loaded', () => {
    setup({ projectMembers: [mkMember('user-2', 'manager')], workspaceRole: null });
    renderProjectDetails();

    expect(screen.getByText('Task One')).toBeInTheDocument();
    expect(screen.queryByTitle('Mark as Done')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Add Task' })
    ).not.toBeInTheDocument();
  });

  test('shows edit affordances for a project contributor', () => {
    setup({ projectMembers: [mkMember('user-1', 'contributor')], workspaceRole: 'member' });
    renderProjectDetails();

    expect(screen.getByRole('button', { name: 'Add Task' })).toBeInTheDocument();
    expect(screen.getByTitle('Mark as Done')).toBeInTheDocument();
  });
});
