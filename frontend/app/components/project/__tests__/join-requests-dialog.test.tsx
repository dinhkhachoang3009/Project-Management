import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { JoinRequestsDialog } from '../join-requests-dialog';

const { joinRequestsMock, resolvePendingMock, resolveMock } = vi.hoisted(() => ({
  joinRequestsMock: vi.fn(),
  resolvePendingMock: vi.fn(),
  resolveMock: vi.fn(),
}));

vi.mock('@/hooks/use-join-request', () => ({
  useGetJoinRequestsQuery: (_projectId: string, enabled: boolean) =>
    joinRequestsMock(enabled),
  useResolveJoinRequestMutation: () => ({
    mutate: resolveMock,
    isPending: resolvePendingMock(),
  }),
}));

const mkRequest = (id: string, name: string, email: string, profilePicture?: string) => ({
  _id: id,
  user: { name, email, profilePicture },
  status: 'pending',
  createdAt: new Date().toISOString(),
});

const requests = [
  mkRequest('req-1', 'Alice Adams', 'alice@example.com', 'https://cdn.example.com/a.png'),
  mkRequest('req-2', 'Bob Brown', 'bob@example.com'),
];

const renderDialog = () =>
  render(<JoinRequestsDialog projectId="p1" isOpen={true} onOpenChange={vi.fn()} />);

beforeEach(() => {
  resolveMock.mockClear();
  resolvePendingMock.mockReturnValue(false);
  joinRequestsMock.mockReturnValue({
    data: { requests, count: requests.length },
  });
});

describe('JoinRequestsDialog (Permission Model v2 Phase 3, Task 14)', () => {
  test('renders each pending request with avatar, name, email and exactly Accept/Reject actions', () => {
    renderDialog();

    expect(screen.getByText('Alice Adams')).toBeInTheDocument();
    expect(screen.getByText('alice@example.com')).toBeInTheDocument();
    expect(screen.getByText('Bob Brown')).toBeInTheDocument();
    expect(screen.getByText('bob@example.com')).toBeInTheDocument();

    const rows = screen.getAllByTestId('join-request-row');
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.querySelector('[data-slot="avatar"]')).toBeTruthy();
      expect(
        within(row)
          .getAllByRole('button')
          .map((button) => button.textContent)
      ).toEqual(['Accept', 'Reject']);
    }
  });

  test('accept resolves with { requestId, action: "accept" } and reject with "reject"', () => {
    renderDialog();

    const rows = screen.getAllByTestId('join-request-row');
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Accept' }));
    fireEvent.click(within(rows[1]).getByRole('button', { name: 'Reject' }));

    expect(resolveMock.mock.calls[0][0]).toEqual({
      requestId: 'req-1',
      action: 'accept',
    });
    expect(resolveMock.mock.calls[1][0]).toEqual({
      requestId: 'req-2',
      action: 'reject',
    });
  });

  test('disables the row action buttons while a resolution is pending', () => {
    resolvePendingMock.mockReturnValue(true);
    renderDialog();

    for (const button of screen.getAllByRole('button', { name: 'Accept' })) {
      expect(button).toBeDisabled();
    }
    for (const button of screen.getAllByRole('button', { name: 'Reject' })) {
      expect(button).toBeDisabled();
    }
  });

  test('shows an empty state when there are no pending requests', () => {
    joinRequestsMock.mockReturnValue({ data: { requests: [], count: 0 } });
    renderDialog();

    expect(screen.getByText('No pending requests')).toBeInTheDocument();
    expect(screen.queryByTestId('join-request-row')).not.toBeInTheDocument();
  });
});
