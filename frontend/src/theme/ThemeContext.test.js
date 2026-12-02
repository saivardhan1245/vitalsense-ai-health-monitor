import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider, useTheme } from './ThemeContext';

function ThemeControl() {
  const { theme, toggleTheme } = useTheme();
  return <button type="button" onClick={toggleTheme}>Theme: {theme}</button>;
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

test('starts dark-first, toggles to light, and persists the choice', () => {
  render(<ThemeProvider><ThemeControl /></ThemeProvider>);
  expect(screen.getByRole('button')).toHaveTextContent('Theme: dark');
  expect(document.documentElement).toHaveAttribute('data-theme', 'dark');

  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByRole('button')).toHaveTextContent('Theme: light');
  expect(document.documentElement).toHaveAttribute('data-theme', 'light');
  expect(window.localStorage.getItem('vitalsense.theme')).toBe('light');
});
