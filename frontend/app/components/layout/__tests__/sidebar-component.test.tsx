import { describe, expect, test } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { SidebarComponent } from '../sidebar-component';

const renderSidebar = () =>
  render(
    <MemoryRouter>
      <SidebarComponent currentWorkspace={null} />
    </MemoryRouter>
  );

describe('Sidebar controls a11y (F1)', () => {
  test('collapse button has an accessible name that flips on click', () => {
    renderSidebar();

    const toggle = screen.getByRole('button', { name: /collapse sidebar/i });
    fireEvent.click(toggle);

    expect(
      screen.getByRole('button', { name: /expand sidebar/i })
    ).toBeTruthy();
  });
});
