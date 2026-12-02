jest.mock('./api', () => ({
  api: {
    auth: { login: jest.fn(), register: jest.fn(), me: jest.fn() },
    profile: { get: jest.fn(), update: jest.fn() },
    vitals: { list: jest.fn(), latest: jest.fn(), trends: jest.fn(), create: jest.fn(), exportCsv: jest.fn() },
    predictions: { list: jest.fn(), latest: jest.fn(), run: jest.fn(), batch: jest.fn() },
    reports: { list: jest.fn(), upload: jest.fn(), get: jest.fn(), download: jest.fn(), remove: jest.fn() },
    reminders: { list: jest.fn(), create: jest.fn(), get: jest.fn(), update: jest.fn(), deactivate: jest.fn(), markDose: jest.fn() },
    alerts: { list: jest.fn(), markRead: jest.fn(), markAllRead: jest.fn() },
    assistant: { status: jest.fn(), chat: jest.fn() },
    health: { get: jest.fn() },
  },
  getApiError: (error, fallback = 'Something went wrong.') => error?.message || fallback,
  getFieldErrors: () => ({}),
}));
jest.mock('socket.io-client', () => ({ io: jest.fn() }));

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { api } from './api';
import { io } from 'socket.io-client';
import App from './App';

let mockSocket;

beforeEach(() => {
  window.localStorage.clear();
  Object.values(api).forEach((resource) => Object.values(resource).forEach((request) => {
    request.mockReset();
    request.mockResolvedValue({});
  }));
  io.mockReset();
  mockSocket = { on: jest.fn(), disconnect: jest.fn() };
  io.mockReturnValue(mockSocket);
});

afterEach(() => {
  window.history.replaceState({}, '', '/');
});

test('redirects an unauthenticated protected URL to the sign-in page', async () => {
  window.history.replaceState({}, '', '/vitals');
  render(<App />);

  expect(await screen.findByRole('heading', { name: 'Sign in to your space' })).toBeInTheDocument();
  expect(api.auth.me).not.toHaveBeenCalled();
});

test('restores a JWT session before rendering a protected page and starts authenticated realtime', async () => {
  window.localStorage.setItem('vitalsense.token', 'patient-jwt');
  window.history.replaceState({}, '', '/vitals');
  api.auth.me.mockResolvedValue({ user: { _id: 'patient-1', name: 'Asha Rao', email: 'asha@example.test' } });
  api.vitals.list.mockResolvedValue({ readings: [] });
  api.vitals.trends.mockResolvedValue({ points: [], statistics: {}, trendSignals: [] });

  render(<App />);

  expect(await screen.findByRole('heading', { name: 'Vitals' })).toBeInTheDocument();
  expect(api.auth.me).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(io).toHaveBeenCalledWith(window.location.origin, expect.objectContaining({ auth: { token: 'patient-jwt' }, path: '/socket.io' })));
  expect(screen.getByText('Your timeline starts here')).toBeInTheDocument();
});
