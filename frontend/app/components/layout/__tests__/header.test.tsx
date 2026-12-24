import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { Header } from '../header';
import type { Workspace } from '@/types';

const logout = vi.fn();
const navigate = vi.fn();

const {
  notificationsMock,
  unreadCountMock,
  markReadMock,
  markAllReadMock,
} = vi.hoisted(() => ({
  notificationsMock: vi.fn(),
  unreadCountMock: vi.fn(),
  markReadMock: vi.fn(),
  markAllReadMock: vi.fn(),
}));

vi.mock('@/provider/auth-context', () => ({
  useAuth: () => ({
    user: {
      _id: 'u-1',
      name: 'John Doe',
      email: 'john.doe@test.local',
    },
    logout,
  }),
}));

vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router')>();
  return {
    ...actual,
    // Header reads workspaces via useLoaderData; no data router in tests
    useLoaderData: () => ({ workspaces: [] as Workspace[] }),
    useNavigate: () => navigate,
  };
});

vi.mock('@/hooks/use-notification', () => ({
  useNotifications: () => notificationsMock(),
  useUnreadCount: () => unreadCountMock(),
  useMarkNotificationRead: () => ({ mutate: markReadMock }),
  useMarkAllNotificationsRead: () => ({ mutate: markAllReadMock }),
}));

const mkNotification = (overrides: Record<string, unknown> = {}) => ({
  _id: 'n-1',
  recipient: 'u-1',
  actor: { _id: 'a-1', name: 'Alice Adams', profilePicture: '' },
  type: 'task_assigned',
  task: 'task-1',
  project: 'project-1',
  workspace: 'ws-1',
  data: { taskTitle: 'Write the report' },
  isRead: false,
  readAt: null,
  createdAt: new Date().toISOString(),
  ...overrides,
});

const renderHeader = () =>
  render(
    <MemoryRouter>
      <Header
        onWorkspaceSelected={vi.fn()}
        selectedWorkspace={null}
        onCreateWorkspace={vi.fn()}
      />
    </MemoryRouter>
  );

const openAccountMenu = () => {
  const trigger = screen.getByRole('button', { name: /account menu/i });
  // radix DropdownMenuTrigger opens on pointerdown, not click
  fireEvent.pointerDown(trigger);
  fireEvent.click(trigger);
  return trigger;
};

const openNotifications = () => {
  const bell = screen.getByRole('button', { name: /notifications/i });
  fireEvent.click(bell);
  return bell;
};

const notificationFixture = () => [
  mkNotification({
    _id: 'n-task',
    type: 'task_assigned',
    data: { taskTitle: 'Write the report' },
  }),
  mkNotification({
    _id: 'n-created',
    type: 'join_request_created',
    task: null,
    data: { projectName: 'Apollo' },
  }),
  mkNotification({
    _id: 'n-approved',
    type: 'join_request_approved',
    task: null,
    data: { projectName: 'Apollo' },
  }),
  mkNotification({
    _id: 'n-rejected',
    type: 'join_request_rejected',
    task: null,
    data: { projectName: 'Apollo' },
  }),
  mkNotification({
    _id: 'n-invited',
    type: 'workspace_invited',
    task: null,
    project: null,
    data: { workspaceName: 'Nimbus' },
  }),
];

describe('Header identity block (E2)', () => {
  beforeEach(() => {
    navigate.mockClear();
    logout.mockClear();
    markReadMock.mockClear();
    markAllReadMock.mockClear();
    unreadCountMock.mockReturnValue({ data: { count: 0 } });
    notificationsMock.mockReturnValue({ data: [] });
  });

  test('avatar trigger has an accessible name', () => {
    renderHeader();
    expect(
      screen.getByRole('button', { name: /account menu/i })
    ).toBeTruthy();
  });

  test('user name is visible next to the avatar', () => {
    renderHeader();
    expect(screen.getByText('John Doe')).toBeTruthy();
  });

  test('opened menu labels with name and email', () => {
    renderHeader();
    openAccountMenu();

    expect(screen.getByText('john.doe@test.local')).toBeTruthy();
  });

  test('Profile menu item links to /user/profile', () => {
    renderHeader();
    openAccountMenu();

    // DropdownMenuItem asChild merges role="menuitem" onto the Link
    const profileItem = screen.getByRole('menuitem', { name: /profile/i });
    expect(profileItem.getAttribute('href')).toBe('/user/profile');
  });
});

describe('Header notification bell (Batch 3, Task F)', () => {
  beforeEach(() => {
    navigate.mockClear();
    markReadMock.mockClear();
    markAllReadMock.mockClear();
    unreadCountMock.mockReturnValue({ data: { count: 0 } });
    notificationsMock.mockReturnValue({ data: [] });
  });

  test('bell aria-label carries the unread count and badge shows it', () => {
    unreadCountMock.mockReturnValue({ data: { count: 3 } });
    renderHeader();

    const bell = screen.getByRole('button', { name: 'Notifications (3 unread)' });
    // the red badge renders the raw count inside the bell
    expect(within(bell).getByTestId('notification-badge')).toHaveTextContent('3');
  });

  test('no unread: plain Notifications label and no badge', () => {
    renderHeader();

    const bell = screen.getByRole('button', { name: 'Notifications' });
    expect(within(bell).queryByTestId('notification-badge')).toBeNull();
  });

  test('popover renders rows through the type label map', () => {
    notificationsMock.mockReturnValue({ data: notificationFixture() });
    renderHeader();
    openNotifications();

    expect(screen.getByText('Alice Adams assigned you a task')).toBeTruthy();
    expect(screen.getByText('Write the report')).toBeTruthy();
    expect(screen.getByText('Alice Adams requested to join Apollo')).toBeTruthy();
    expect(screen.getByText('Alice Adams approved your join request')).toBeTruthy();
    expect(screen.getByText('Alice Adams rejected your join request')).toBeTruthy();
    expect(screen.getByText('Alice Adams invited you to Nimbus')).toBeTruthy();
  });

  test('unread rows are highlighted, read rows are not', () => {
    notificationsMock.mockReturnValue({
      data: [
        mkNotification({ _id: 'n-unread', isRead: false }),
        mkNotification({ _id: 'n-read', isRead: true, readAt: new Date().toISOString() }),
      ],
    });
    renderHeader();
    openNotifications();

    const rows = screen.getAllByTestId('notification-item');
    expect(rows).toHaveLength(2);
    expect(rows[0].getAttribute('data-unread')).toBe('true');
    expect(rows[1].getAttribute('data-unread')).toBeNull();
  });

  test('Mark all read triggers the read-all mutation', () => {
    notificationsMock.mockReturnValue({ data: notificationFixture() });
    renderHeader();
    openNotifications();

    fireEvent.click(screen.getByRole('button', { name: /mark all read/i }));
    expect(markAllReadMock).toHaveBeenCalledTimes(1);
  });

  test('clicking an unread task_assigned item marks read and navigates to the task', () => {
    notificationsMock.mockReturnValue({
      data: [mkNotification({ _id: 'n-task', type: 'task_assigned' })],
    });
    renderHeader();
    openNotifications();

    fireEvent.click(screen.getAllByTestId('notification-item')[0]);
    expect(markReadMock).toHaveBeenCalledWith('n-task');
    expect(navigate).toHaveBeenCalledWith(
      '/workspaces/ws-1/projects/project-1/tasks/task-1'
    );
  });

  test('click-through route follows the notification type', () => {
    const cases = [
      {
        type: 'join_request_created',
        expected: '/workspaces/ws-1/projects/project-1',
      },
      {
        type: 'join_request_approved',
        expected: '/workspaces/ws-1/projects/project-1',
      },
      {
        type: 'join_request_rejected',
        expected: '/workspaces/ws-1/projects/project-1',
      },
      {
        type: 'workspace_invited',
        expected: '/workspaces',
      },
    ];

    for (const item of cases) {
      navigate.mockClear();
      markReadMock.mockClear();
      notificationsMock.mockReturnValue({
        data: [mkNotification({ _id: 'n-x', type: item.type, task: null })],
      });
      const { unmount } = renderHeader();
      openNotifications();

      fireEvent.click(screen.getAllByTestId('notification-item')[0]);
      expect(markReadMock).toHaveBeenCalledWith('n-x');
      expect(navigate).toHaveBeenCalledWith(item.expected);
      unmount();
    }
  });

  test('clicking an already-read item only navigates, no mutation', () => {
    notificationsMock.mockReturnValue({
      data: [
        mkNotification({
          _id: 'n-read',
          type: 'task_assigned',
          isRead: true,
          readAt: new Date().toISOString(),
        }),
      ],
    });
    renderHeader();
    openNotifications();

    fireEvent.click(screen.getAllByTestId('notification-item')[0]);
    expect(markReadMock).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(
      '/workspaces/ws-1/projects/project-1/tasks/task-1'
    );
  });

  test('empty list shows the No notifications state instead of the stub', () => {
    renderHeader();
    openNotifications();

    expect(screen.getByText('No notifications')).toBeTruthy();
    expect(screen.queryByText(/under development/i)).toBeNull();
  });
});
