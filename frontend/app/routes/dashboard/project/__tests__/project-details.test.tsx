import { describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import ProjectDetails from '../project-details';

const {
  projectTasksMock,
  workspaceDetailsMock,
  joinRequestsMock,
  joinRequestStatusMock,
  requestJoinMock,
} = vi.hoisted(() => ({
  projectTasksMock: vi.fn(),
  workspaceDetailsMock: vi.fn(),
  joinRequestsMock: vi.fn(),
  joinRequestStatusMock: vi.fn(),
  requestJoinMock: vi.fn(),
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

vi.mock('@/hooks/use-join-request', () => ({
  useGetJoinRequestsQuery: (_projectId: string, enabled: boolean) =>
    joinRequestsMock(enabled),
  useMyJoinRequestStatusQuery: () => joinRequestStatusMock(),
  useRequestJoinProjectMutation: () => ({
    mutate: requestJoinMock,
    isPending: false,
  }),
  useResolveJoinRequestMutation: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock('@/components/project/edit-project-dialog', () => ({
  EditProjectDialog: () => null,
}));

vi.mock('@/components/project/join-requests-dialog', () => ({
  JoinRequestsDialog: () => null,
}));

vi.mock('@/components/task/create-task-dialog', () => ({
  CreateTaskDialog: () => null,
}));

const mkMember = (userId: string, role: string) => ({
  user: { _id: userId, name: userId, email: `${userId}@x.com` },
  role,
});

const mkTask = (id: string, title: string, assignees: { _id: string; name: string }[] = []) => ({
  _id: id,
  title,
  status: 'To Do',
  priority: 'Medium',
  project: 'p1',
  assignees,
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
  joinRequestCount = 0,
  myJoinRequestStatus = 'none',
  taskAssignees = [],
}: {
  projectMembers?: { user: { _id: string }; role: string }[];
  workspaceRole?: string | null;
  joinRequestCount?: number;
  myJoinRequestStatus?: 'none' | 'pending' | 'approved' | 'rejected';
  taskAssignees?: { _id: string; name: string }[];
}) => {
  projectTasksMock.mockReturnValue({
    data: {
      tasks: [mkTask('task-1', 'Task One', taskAssignees)],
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
  joinRequestsMock.mockReturnValue({
    data: { requests: [], count: joinRequestCount },
  });
  joinRequestStatusMock.mockReturnValue({
    data: { status: myJoinRequestStatus },
  });
  requestJoinMock.mockClear();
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

  // Batch 3 Task A mirror rewrite: status buttons on the board are now
  // per-task gated (manager, or contributor-assignee) — a contributor who is
  // not an assignee of the task no longer sees them, while task creation
  // keeps the v2 contributor rule.
  test('hides the status buttons for a project contributor who is NOT an assignee, but keeps Add Task', () => {
    setup({ projectMembers: [mkMember('user-1', 'contributor')], workspaceRole: 'member' });
    renderProjectDetails();

    expect(screen.getByRole('button', { name: 'Add Task' })).toBeInTheDocument();
    expect(screen.queryByTitle('Mark as Done')).not.toBeInTheDocument();
  });

  test('shows the status buttons for a project contributor who IS an assignee of the task', () => {
    setup({
      projectMembers: [mkMember('user-1', 'contributor')],
      workspaceRole: 'member',
      taskAssignees: [{ _id: 'user-1', name: 'Test User' }],
    });
    renderProjectDetails();

    expect(screen.getByRole('button', { name: 'Add Task' })).toBeInTheDocument();
    expect(screen.getByTitle('Mark as Done')).toBeInTheDocument();
  });

  test('shows the status buttons for a project manager regardless of assignees', () => {
    setup({
      projectMembers: [mkMember('user-1', 'manager')],
      workspaceRole: 'member',
    });
    renderProjectDetails();

    expect(screen.getByTitle('Mark as Done')).toBeInTheDocument();
  });
});

describe('ProjectDetails — request-to-join (Permission Model v2 Phase 3, Task 14)', () => {
  test('shows the Requests button for an approver (ws admin) and hides it for a plain member', () => {
    setup({ projectMembers: [mkMember('user-2', 'manager')], workspaceRole: 'admin' });
    const { unmount } = renderProjectDetails();

    expect(screen.getByRole('button', { name: 'Requests' })).toBeInTheDocument();
    // the pending-requests query is only enabled for approvers
    expect(joinRequestsMock).toHaveBeenCalledWith(true);
    unmount();

    setup({ projectMembers: [mkMember('user-2', 'manager')], workspaceRole: 'member' });
    renderProjectDetails();

    expect(screen.queryByRole('button', { name: 'Requests' })).not.toBeInTheDocument();
  });

  test('shows the red dot on Requests only when there are pending requests', () => {
    setup({
      projectMembers: [mkMember('user-2', 'manager')],
      workspaceRole: 'admin',
      joinRequestCount: 2,
    });
    const { unmount } = renderProjectDetails();

    expect(screen.getByTestId('requests-dot')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Requests (2 pending)' })
    ).toBeInTheDocument();
    unmount();

    setup({
      projectMembers: [mkMember('user-2', 'manager')],
      workspaceRole: 'admin',
      joinRequestCount: 0,
    });
    renderProjectDetails();

    expect(screen.queryByTestId('requests-dot')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Requests' })).toBeInTheDocument();
  });

  test('a workspace member without a project role can request to join', () => {
    setup({
      projectMembers: [mkMember('user-2', 'manager')],
      workspaceRole: 'member',
      myJoinRequestStatus: 'none',
    });
    renderProjectDetails();

    fireEvent.click(screen.getByRole('button', { name: 'Request to join' }));
    expect(requestJoinMock).toHaveBeenCalledTimes(1);
  });

  test('shows "Requested" (disabled) while the own join request is pending', () => {
    setup({
      projectMembers: [mkMember('user-2', 'manager')],
      workspaceRole: 'member',
      myJoinRequestStatus: 'pending',
    });
    renderProjectDetails();

    const button = screen.getByRole('button', { name: 'Requested' });
    expect(button).toBeDisabled();
  });

  test('shows the join button again for an approved-then-removed member (gates on actual membership)', () => {
    setup({
      projectMembers: [mkMember('user-2', 'manager')],
      workspaceRole: 'member',
      myJoinRequestStatus: 'approved',
    });
    renderProjectDetails();

    const button = screen.getByRole('button', { name: 'Request to join' });
    expect(button).not.toBeDisabled();
  });

  test('tells a rejected joiner their previous request was declined while keeping re-request enabled', () => {
    setup({
      projectMembers: [mkMember('user-2', 'manager')],
      workspaceRole: 'member',
      myJoinRequestStatus: 'rejected',
    });
    renderProjectDetails();

    expect(
      screen.getByText('Your previous request was declined')
    ).toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Request to join' });
    expect(button).toBeInTheDocument();
    expect(button).not.toBeDisabled();
  });

  test('does not show the declined message for a joiner with no request history', () => {
    setup({
      projectMembers: [mkMember('user-2', 'manager')],
      workspaceRole: 'member',
      myJoinRequestStatus: 'none',
    });
    renderProjectDetails();

    expect(
      screen.queryByText('Your previous request was declined')
    ).not.toBeInTheDocument();
  });

  test('never shows the join button for an existing project member', () => {
    setup({
      projectMembers: [mkMember('user-1', 'contributor')],
      workspaceRole: 'member',
      myJoinRequestStatus: 'none',
    });
    renderProjectDetails();

    expect(screen.queryByRole('button', { name: 'Request to join' })).not.toBeInTheDocument();
  });
});
