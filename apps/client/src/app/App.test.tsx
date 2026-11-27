import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it } from 'vitest';
import { App } from './App';

it('renders the home page at the root route', () => {
  render(<MemoryRouter initialEntries={['/']}><App /></MemoryRouter>);

  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Smart Home');
});
