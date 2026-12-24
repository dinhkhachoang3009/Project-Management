import { describe, expect, test, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import TaskDetails from '../task-details';

const { taskByIdMock, workspaceDetailsMock, taskTitleProps, commentSectionProps, taskStatusProps, taskAssigneesProps } =
  vi.hoisted(() => ({
    taskByIdMock: vi.fn(),
    workspaceDetailsMock: vi.fn(),
    taskTitleProps: vi.fn(),
    commentSectionProps: vi.fn(),
    taskStatusProps: vi.fn(),
    taskAssigneesProps: vi.fn(),
  }));

vi.mock('@/provider/auth-context', () => ({
  useAuth: () => ({
    user: { _id: 'user-1', name: 'Test User', email: 'test@example.com' },
  }),
}));

vi.mock('@/hooks/use-task', () => ({
  useTaskByIdQuery: () => taskByIdMock(),
  useWatchTaskMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useAchievedTaskMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateTaskStatus: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateTaskPriority: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateTaskAssignees: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateTaskTitle: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateTaskDescription: () => ({ mutate: vi.fn(), isPending: false }),
  useAddSubTaskMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateSubTaskMutation: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock('@/hooks/use-workspace', () => ({
  useGetWorkspaceDetailsQuery: () => workspaceDetailsMock(),
}));

// Stubbed so the test observes only the gating decision in task-details,
// not the comment/activity data fetching itself.
vi.mock('@/components/task/comment-section', () => ({
  CommentSection: (props: Record<string, unknown>) => {
    commentSectionProps(props);
    return <div data-testid="comment-section">Comments</div>;
  },
}));

// Captures the readOnly prop task-details computes (observer write gate).
vi.mock('@/components/task/task-title', () => ({
  TaskTitle: (props: { title: string }) => {
    taskTitleProps(props);
    return <h2>{props.title}</h2>;
  },
}));

// Captures the readOnly prop task-details computes for the status gate
// (Batch 3 Task A mirror: manager OR contributor-assignee).
vi.mock('@/components/task/task-status-selector', () => ({
  TaskStatusSelector: (props: Record<string, unknown>) => {
    taskStatusProps(props);
    return <div data-testid="status-selector">{String(props.status)}</div>;
  },
}));

// Captures the readOnly prop task-details computes for the assignee gate
// (Batch 3 Task A mirror: manager-only).
vi.mock('@/components/task/task-assignees-selector', () => ({
  TaskAssigneesSelector: (props: Record<string, unknown>) => {
    taskAssigneesProps(props);
    return <div data-testid="assignees-selector">Assignees</div>;
  },
}));

vi.mock('@/components/task/task-activity', () => ({
  TaskActivity: () => <div data-testid="task-activity">Activity</div>,
}));

const mkMember = (userId: string, role: string) => ({
  user: { _id: userId, name: userId, email: `${userId}@x.com` },
  role,
});

const renderTaskDetails = () =>
  render(
    <MemoryRouter
      initialEntries={['/workspaces/ws1/projects/p1/tasks/t1']}
    >
      <Routes>
        <Route
          path="/workspaces/:workspaceId/projects/:projectId/tasks/:taskId"
          element={<TaskDetails />}
        />
      </Routes>
    </MemoryRouter>
  );

const mkAssignee = (userId: string) => ({
  _id: userId,
  name: userId,
  email: `${userId}@x.com`,
});

const setup = ({
  projectMembers,
  workspaceRole,
  assignees = [],
}: {
  projectMembers?: { user: { _id: string }; role: string }[];
  workspaceRole?: string | null;
  assignees?: { _id: string; name: string }[];
}) => {
  taskByIdMock.mockReturnValue({
    data: {
      task: {
        _id: 't1',
        title: 'Task One',
        description: '',
        status: 'To Do',
        priority: 'Medium',
        subtasks: [],
        watchers: [],
        assignees,
        createdAt: new Date().toISOString(),
      },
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

describe('TaskDetails — comment visibility (Permission Model v2, Task 5)', () => {
  test('hides CommentSection for a workspace member who is not a project member', () => {
    setup({ projectMembers: [mkMember('user-2', 'manager')], workspaceRole: 'member' });
    renderTaskDetails();

    expect(
      screen.getByRole('heading', { level: 1, name: 'Task One' })
    ).toBeInTheDocument();
    expect(screen.queryByTestId('comment-section')).not.toBeInTheDocument();
  });

  test('hides CommentSection when the workspace details cannot be loaded', () => {
    setup({ projectMembers: [mkMember('user-2', 'manager')], workspaceRole: null });
    renderTaskDetails();

    expect(screen.queryByTestId('comment-section')).not.toBeInTheDocument();
  });

  test('shows CommentSection for a project contributor', () => {
    setup({ projectMembers: [mkMember('user-1', 'contributor')], workspaceRole: 'member' });
    renderTaskDetails();

    expect(screen.getByTestId('comment-section')).toBeInTheDocument();
  });

  test('shows CommentSection for a project manager', () => {
    setup({ projectMembers: [mkMember('user-1', 'manager')], workspaceRole: 'member' });
    renderTaskDetails();

    expect(screen.getByTestId('comment-section')).toBeInTheDocument();
  });

  test('shows CommentSection for a workspace admin who is not a project member', () => {
    setup({ projectMembers: [mkMember('user-2', 'manager')], workspaceRole: 'admin' });
    renderTaskDetails();

    expect(screen.getByTestId('comment-section')).toBeInTheDocument();
  });

  test('shows CommentSection for a workspace owner who is not a project member', () => {
    setup({ projectMembers: [mkMember('user-2', 'manager')], workspaceRole: 'owner' });
    renderTaskDetails();

    expect(screen.getByTestId('comment-section')).toBeInTheDocument();
  });
});

describe('TaskDetails — read-only observers (Permission Model v2 fix wave C2)', () => {
  beforeEach(() => {
    taskTitleProps.mockClear();
    commentSectionProps.mockClear();
    taskStatusProps.mockClear();
    taskAssigneesProps.mockClear();
  });

  const expectReadOnlyPage = () => {
    // status + priority selectors render read-only spans, not selects
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    // title edit affordance hidden (readOnly passes through to TaskTitle)
    const titleProps = taskTitleProps.mock.calls.at(-1)?.[0];
    expect(titleProps).toMatchObject({ readOnly: true });
    // status + assignees gated by the Batch 3 Task A mirror helpers
    expect(taskStatusProps.mock.calls.at(-1)?.[0]).toMatchObject({ readOnly: true });
    expect(taskAssigneesProps.mock.calls.at(-1)?.[0]).toMatchObject({ readOnly: true });
    // archive + watch affordances hidden (watch requires project membership)
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Watch' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unwatch' })).not.toBeInTheDocument();
  };

  test('renders the page read-only for a plain workspace member who is not a project member', () => {
    setup({ projectMembers: [mkMember('user-2', 'manager')], workspaceRole: 'member' });
    renderTaskDetails();

    expectReadOnlyPage();
    // comment section is hidden entirely for this persona (no comment access)
    expect(screen.queryByTestId('comment-section')).not.toBeInTheDocument();
    expect(commentSectionProps).not.toHaveBeenCalled();
  });

  test('renders the page read-only for a workspace admin who is not a project member', () => {
    setup({ projectMembers: [mkMember('user-2', 'manager')], workspaceRole: 'admin' });
    renderTaskDetails();

    expectReadOnlyPage();
    // ws admin CAN view comments, but the section is write-gated
    expect(screen.getByTestId('comment-section')).toBeInTheDocument();
    expect(commentSectionProps.mock.calls.at(-1)?.[0]).toMatchObject({ readOnly: true });
  });

  test('renders the page read-only for a project viewer', () => {
    setup({ projectMembers: [mkMember('user-1', 'viewer')], workspaceRole: 'member' });
    renderTaskDetails();

    expectReadOnlyPage();
  });

  test('gates a project contributor who is NOT an assignee: status + assignees read-only, the rest editable', () => {
    setup({
      projectMembers: [mkMember('user-1', 'contributor')],
      workspaceRole: 'member',
      assignees: [mkAssignee('user-2')],
    });
    renderTaskDetails();

    // only the priority select stays editable (v2 rule kept); status + assignees are gated
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    const titleProps = taskTitleProps.mock.calls.at(-1)?.[0];
    expect(titleProps).toMatchObject({ readOnly: false });
    expect(screen.queryByRole('button', { name: 'Archive' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Watch' })).toBeInTheDocument();
    expect(commentSectionProps.mock.calls.at(-1)?.[0]).toMatchObject({ readOnly: false });
    // Batch 3 Task A mirror: BE 403s a contributor non-assignee on status, and
    // any contributor on assignees
    expect(taskStatusProps.mock.calls.at(-1)?.[0]).toMatchObject({ readOnly: true });
    expect(taskAssigneesProps.mock.calls.at(-1)?.[0]).toMatchObject({ readOnly: true });
  });

  test('lets a project contributor who IS an assignee change status, but not edit assignees', () => {
    setup({
      projectMembers: [mkMember('user-1', 'contributor')],
      workspaceRole: 'member',
      assignees: [mkAssignee('user-1')],
    });
    renderTaskDetails();

    expect(taskStatusProps.mock.calls.at(-1)?.[0]).toMatchObject({ readOnly: false });
    expect(taskAssigneesProps.mock.calls.at(-1)?.[0]).toMatchObject({ readOnly: true });
    // priority keeps the v2 contributor-write rule
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    const titleProps = taskTitleProps.mock.calls.at(-1)?.[0];
    expect(titleProps).toMatchObject({ readOnly: false });
  });

  test('lets a project manager change status and edit assignees', () => {
    setup({
      projectMembers: [mkMember('user-1', 'manager')],
      workspaceRole: 'member',
    });
    renderTaskDetails();

    expect(taskStatusProps.mock.calls.at(-1)?.[0]).toMatchObject({ readOnly: false });
    expect(taskAssigneesProps.mock.calls.at(-1)?.[0]).toMatchObject({ readOnly: false });
    // priority keeps the v2 contributor-write rule
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
  });
});
