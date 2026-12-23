import { describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CommentSection } from '../comment-section';

vi.mock('@/hooks/use-comment', () => ({
  useAddCommentMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useGetCommentsByTaskIdQuery: () => ({
    data: [
      {
        _id: 'c1',
        text: 'Hello from the list',
        author: { name: 'Alice' },
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    ],
    isLoading: false,
  }),
}));

describe('CommentSection — readOnly write gate (Permission Model v2 fix wave)', () => {
  test('shows the input block and the comment list by default', () => {
    render(<CommentSection taskId="t1" />);

    expect(screen.getByText('Hello from the list')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Add a comment')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Post Comment' })
    ).toBeInTheDocument();
  });

  test('readOnly hides ONLY the input block, keeping the comment list', () => {
    render(<CommentSection taskId="t1" readOnly />);

    expect(screen.getByText('Hello from the list')).toBeInTheDocument();
    expect(
      screen.queryByPlaceholderText('Add a comment')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Post Comment' })
    ).not.toBeInTheDocument();
  });
});
