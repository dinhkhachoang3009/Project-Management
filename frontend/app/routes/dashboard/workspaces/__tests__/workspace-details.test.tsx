import { describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import WorkspaceDetails from '../workspace-details';

const { workspaceQueryMock } = vi.hoisted(() => ({
  workspaceQueryMock: vi.fn(),
}));

vi.mock('@/provider/auth-context', () => ({
  useAuth: () => ({
    user: { _id: 'user-1', name: 'Test User', email: 'test@example.com' },
  }),
}));

vi.mock('@/hooks/use-workspace', () => ({
  useGetWorkspaceQuery: () => workspaceQueryMock(),
}));

vi.mock('@/components/project/create-project', () => ({
  CreateProjectDialog: () => null,
}));

vi.mock('@/components/workspace/invite-member', () => ({
  InviteMemberDialog: () => null,
}));

vi.mock('@/components/workspace/edit-workspace-dialog', () => ({
  EditWorkspaceDialog: () => null,
}));

const mkMember = (userId: string, role: string) => ({
  _id: `m-${userId}`,
  user: { _id: userId, name: userId, email: `${userId}@x.com` },
  role,
  joinedAt: new Date('2026-01-01'),
});

const renderWorkspaceDetails = () =>
  render(
    <MemoryRouter initialEntries={['/workspaces/ws1']}>
      <Routes>
        <Route path="/workspaces/:workspaceId" element={<WorkspaceDetails />} />
      </Routes>
    </MemoryRouter>
  );

const setup = ({ members }: { members: { user: { _id: string }; role: string }[] }) => {
  workspaceQueryMock.mockReturnValue({
    data: {
      workspace: {
        _id: 'ws1',
        name: 'Workspace One',
        color: '#3b82f6',
        owner: 'user-1',
        members,
        createdAt: new Date('2026-01-01'),
        updatedAt: new Date('2026-01-01'),
      },
      projects: [],
    },
    isLoading: false,
  });
};

describe('WorkspaceDetails — create-project gate (Permission Model v2 Phase 2, R2)', () => {
  test('a plain workspace member sees no Create Project trigger', () => {
    setup({ members: [mkMember('user-1', 'member'), mkMember('user-2', 'owner')] });
    renderWorkspaceDetails();

    expect(screen.getByText('Workspace One')).toBeInTheDocument();
    expect(
      screen.queryAllByRole('button', { name: 'Create Project' })
    ).toHaveLength(0);
  });

  test('a workspace admin sees the Create Project trigger', () => {
    setup({ members: [mkMember('user-1', 'admin')] });
    renderWorkspaceDetails();

    expect(
      screen.getAllByRole('button', { name: 'Create Project' }).length
    ).toBeGreaterThan(0);
  });

  test('the workspace owner sees the Create Project trigger', () => {
    setup({ members: [mkMember('user-1', 'owner')] });
    renderWorkspaceDetails();

    expect(
      screen.getAllByRole('button', { name: 'Create Project' }).length
    ).toBeGreaterThan(0);
  });

  test('a member whose role cannot be resolved sees no Create Project trigger', () => {
    setup({ members: [mkMember('user-2', 'member')] });
    renderWorkspaceDetails();

    expect(
      screen.queryAllByRole('button', { name: 'Create Project' })
    ).toHaveLength(0);
  });
});
