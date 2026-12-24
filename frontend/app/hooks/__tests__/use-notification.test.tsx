import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { ReactNode } from 'react';
import {
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
  useUnreadCount,
} from '../use-notification';

const { fetchDataMock, updateDataMock } = vi.hoisted(() => ({
  fetchDataMock: vi.fn(),
  updateDataMock: vi.fn(),
}));

vi.mock('@/lib/fetch-util', () => ({
  fetchData: fetchDataMock,
  updateData: updateDataMock,
}));

const wrap = (queryClient: QueryClient) => {
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return Wrapper;
};

describe('use-notification hooks (Batch 3, Task F)', () => {
  beforeEach(() => {
    fetchDataMock.mockReset();
    updateDataMock.mockReset();
  });

  test('useNotifications hits GET /notifications on the ["notifications"] key', async () => {
    fetchDataMock.mockResolvedValue([{ _id: 'n-1' }]);
    const client = new QueryClient();

    const { result } = renderHook(() => useNotifications(), {
      wrapper: wrap(client),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetchDataMock).toHaveBeenCalledWith('/notifications');
    expect(client.getQueryData(['notifications'])).toEqual([{ _id: 'n-1' }]);
  });

  test('useUnreadCount hits GET /notifications/unread-count on the pinned key', async () => {
    fetchDataMock.mockResolvedValue({ count: 2 });
    const client = new QueryClient();

    const { result } = renderHook(() => useUnreadCount(), {
      wrapper: wrap(client),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetchDataMock).toHaveBeenCalledWith('/notifications/unread-count');
    expect(client.getQueryData(['notifications', 'unread-count'])).toEqual({
      count: 2,
    });
  });

  test('marking one read PUTs /notifications/:id/read and invalidates both keys', async () => {
    updateDataMock.mockResolvedValue({ _id: 'n-1', isRead: true });
    fetchDataMock.mockResolvedValue([]);
    const client = new QueryClient();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');

    const { result } = renderHook(() => useMarkNotificationRead(), {
      wrapper: wrap(client),
    });

    result.current.mutate('n-1');

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(updateDataMock).toHaveBeenCalledWith('/notifications/n-1/read', {});
    const invalidatedKeys = invalidateSpy.mock.calls.map(
      (call) => (call[0] as { queryKey: readonly unknown[] }).queryKey
    );
    expect(invalidatedKeys).toContainEqual(['notifications']);
    expect(invalidatedKeys).toContainEqual(['notifications', 'unread-count']);
  });

  test('read-all PUTs /notifications/read-all and invalidates both keys', async () => {
    updateDataMock.mockResolvedValue({ message: 'All notifications marked as read' });
    fetchDataMock.mockResolvedValue([]);
    const client = new QueryClient();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');

    const { result } = renderHook(() => useMarkAllNotificationsRead(), {
      wrapper: wrap(client),
    });

    result.current.mutate();

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(updateDataMock).toHaveBeenCalledWith('/notifications/read-all', {});
    const invalidatedKeys = invalidateSpy.mock.calls.map(
      (call) => (call[0] as { queryKey: readonly unknown[] }).queryKey
    );
    expect(invalidatedKeys).toContainEqual(['notifications']);
    expect(invalidatedKeys).toContainEqual(['notifications', 'unread-count']);
  });
});
