import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import WorkspaceInvite from '../workspace-invite';
import { InviteMemberDialog } from '@/components/workspace/invite-member';

const acceptInviteByToken = vi.fn();
const inviteMember = vi.fn();
const generateInviteLink = vi.fn();

// details 403/undefined -> the join flow must NOT depend on member-only data
vi.mock('@/hooks/use-workspace', () => ({
  useGetWorkspaceDetailsQuery: () => ({ data: undefined, isLoading: false }),
  useAcceptInviteByTokenMutation: () => ({
    mutate: acceptInviteByToken,
    isPending: false,
  }),
  useAcceptGenerateInviteMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useInviteMemberMutation: () => ({ mutate: inviteMember, isPending: false }),
  useGenerateInviteLinkMutation: () => ({
    mutate: generateInviteLink,
    isPending: false,
  }),
}));

const renderInvitePage = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route
          path="/workspace-invite/:workspaceId"
          element={<WorkspaceInvite />}
        />
      </Routes>
    </MemoryRouter>
  );

describe('WorkspaceInvite page (non-member join flow)', () => {
  test('shows the Accept CTA and uses it when tk present, even without workspace details', () => {
    renderInvitePage('/workspace-invite/ws123?tk=tok123');
    const button = screen.getByRole('button', { name: 'Accept Invitation' });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(acceptInviteByToken).toHaveBeenCalledWith(
      'tok123',
      expect.anything()
    );
  });
});

describe('InviteMemberDialog — role options (Permission Model v2 Phase 2)', () => {
  const renderDialog = () =>
    render(
      <InviteMemberDialog
        isOpen
        onOpenChange={vi.fn()}
        workspaceId="ws1"
      />
    );

  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('email tab offers admin and member roles only — no viewer option', () => {
    renderDialog();

    expect(screen.getByText('admin')).toBeInTheDocument();
    expect(screen.getByText('member')).toBeInTheDocument();
    expect(screen.queryByText('viewer')).not.toBeInTheDocument();
  });

  test('email invite keeps sending a role (admin or member only)', async () => {
    renderDialog();

    fireEvent.change(screen.getByPlaceholderText('Enter email'), {
      target: { value: 'new.member@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(inviteMember).toHaveBeenCalledWith(
        {
          workspaceId: 'ws1',
          email: 'new.member@example.com',
          role: 'member',
        },
        expect.anything()
      );
    });
  });

  test('link tab generates the link without sending a role in its payload', async () => {
    renderDialog();

    // radix TabsTrigger activates on mousedown, not click
    const linkTab = screen.getByRole('tab', { name: 'Share Link' });
    fireEvent.mouseDown(linkTab);

    await waitFor(() => {
      expect(generateInviteLink).toHaveBeenCalledTimes(1);
    });
    const payload = generateInviteLink.mock.calls[0][0];
    expect(payload).toEqual({ workspaceId: 'ws1' });
    expect('role' in payload).toBe(false);
  });

  test('regenerating the link sends only the regenerate flag — no role', async () => {
    // the first link generation succeeds, so the copy/regenerate controls enable
    generateInviteLink.mockImplementation((_input, opts) => {
      opts?.onSuccess?.({ link: 'http://localhost:5173/workspace-invite/ws1?tk=tok' });
    });

    renderDialog();
    // radix TabsTrigger activates on mousedown, not click
    const linkTab = screen.getByRole('tab', { name: 'Share Link' });
    fireEvent.mouseDown(linkTab);

    const regenerateButton = await screen.findByRole('button', {
      name: 'Regenerate link',
    });
    fireEvent.click(regenerateButton);

    expect(generateInviteLink).toHaveBeenCalledTimes(2);
    const regeneratePayload = generateInviteLink.mock.calls[1][0];
    expect(regeneratePayload).toEqual({ workspaceId: 'ws1', regenerate: true });
    expect('role' in regeneratePayload).toBe(false);
  });
});
