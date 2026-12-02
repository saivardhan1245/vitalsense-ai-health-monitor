jest.mock('../api', () => ({
  api: {
    auth: { me: jest.fn(), login: jest.fn(), register: jest.fn() },
  },
}));

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { api } from '../api';
import { AuthProvider, useAuth } from './AuthContext';

function AuthSnapshot() {
  const { user, ready, login, logout } = useAuth();
  return (
    <div>
      <span data-testid="session-state">{ready ? 'ready' : 'loading'}</span>
      <span data-testid="session-user">{user?.email || 'signed out'}</span>
      <button type="button" onClick={() => login({ email: 'patient@example.test', password: 'SafePass123' })}>Sign in</button>
      <button type="button" onClick={logout}>Sign out</button>
    </div>
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  window.localStorage.clear();
});

test('restores a stored JWT by validating the current session with /auth/me', async () => {
  window.localStorage.setItem('vitalsense.token', 'stored-jwt');
  api.auth.me.mockResolvedValue({ user: { email: 'patient@example.test' } });

  render(<AuthProvider><AuthSnapshot /></AuthProvider>);

  expect(screen.getByTestId('session-state')).toHaveTextContent('loading');
  await waitFor(() => expect(screen.getByTestId('session-user')).toHaveTextContent('patient@example.test'));
  expect(api.auth.me).toHaveBeenCalledTimes(1);
  expect(window.localStorage.getItem('vitalsense.token')).toBe('stored-jwt');
});

test('stores a successful login session and clears it on logout or unauthorized API response', async () => {
  api.auth.login.mockResolvedValue({ token: 'new-jwt', user: { email: 'patient@example.test' } });
  render(<AuthProvider><AuthSnapshot /></AuthProvider>);

  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  await waitFor(() => expect(window.localStorage.getItem('vitalsense.token')).toBe('new-jwt'));
  expect(screen.getByTestId('session-user')).toHaveTextContent('patient@example.test');

  act(() => window.dispatchEvent(new Event('vitalsense:unauthorized')));
  await waitFor(() => expect(screen.getByTestId('session-user')).toHaveTextContent('signed out'));
  expect(window.localStorage.getItem('vitalsense.token')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  await waitFor(() => expect(window.localStorage.getItem('vitalsense.token')).toBe('new-jwt'));
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(window.localStorage.getItem('vitalsense.token')).toBeNull();
  expect(screen.getByTestId('session-user')).toHaveTextContent('signed out');
});

test('drops an invalid stored session when /auth/me rejects it', async () => {
  window.localStorage.setItem('vitalsense.token', 'invalid-jwt');
  api.auth.me.mockRejectedValue(new Error('Unauthorized'));

  render(<AuthProvider><AuthSnapshot /></AuthProvider>);

  await waitFor(() => expect(screen.getByTestId('session-state')).toHaveTextContent('ready'));
  expect(window.localStorage.getItem('vitalsense.token')).toBeNull();
  expect(screen.getByTestId('session-user')).toHaveTextContent('signed out');
});
