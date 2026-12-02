jest.mock('socket.io-client', () => ({ io: jest.fn() }));
jest.mock('../auth/AuthContext', () => ({ useAuth: jest.fn() }));

import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { io } from 'socket.io-client';
import { useAuth } from '../auth/AuthContext';
import { RealtimeProvider, useRealtime } from './RealtimeContext';

function RealtimeSnapshot() {
  const { socketStatus, unreadCount, toasts } = useRealtime();
  return <div><span data-testid="socket-status">{socketStatus}</span><span data-testid="unread-count">{unreadCount}</span><span data-testid="toast-count">{toasts.length}</span></div>;
}

let handlers;
let socket;

beforeEach(() => {
  jest.clearAllMocks();
  handlers = {};
  socket = {
    on: jest.fn((event, handler) => { handlers[event] = handler; }),
    disconnect: jest.fn(),
  };
  io.mockReturnValue(socket);
  useAuth.mockReturnValue({ token: 'patient-jwt' });
});

test('authenticates the same-origin Socket.IO connection and records live health alerts', () => {
  const { unmount } = render(<RealtimeProvider><RealtimeSnapshot /></RealtimeProvider>);

  expect(io).toHaveBeenCalledWith(window.location.origin, expect.objectContaining({
    path: '/socket.io',
    auth: { token: 'patient-jwt' },
    transports: ['websocket', 'polling'],
  }));
  expect(screen.getByTestId('socket-status')).toHaveTextContent('connecting');

  act(() => handlers.connect());
  expect(screen.getByTestId('socket-status')).toHaveTextContent('connected');

  act(() => handlers.health_alert({ _id: 'alert-1', message: 'Review a new reading.' }));
  expect(screen.getByTestId('unread-count')).toHaveTextContent('1');
  expect(screen.getByTestId('toast-count')).toHaveTextContent('1');

  unmount();
  expect(socket.disconnect).toHaveBeenCalledTimes(1);
});

test('does not create a socket when there is no authenticated token', () => {
  useAuth.mockReturnValue({ token: null });
  render(<RealtimeProvider><RealtimeSnapshot /></RealtimeProvider>);
  expect(io).not.toHaveBeenCalled();
  expect(screen.getByTestId('socket-status')).toHaveTextContent('offline');
});
