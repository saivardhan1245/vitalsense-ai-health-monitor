jest.mock('axios', () => {
  const instance = {
    interceptors: {
      request: { use: jest.fn() },
      response: { use: jest.fn() },
    },
  };
  return {
    __esModule: true,
    default: { create: jest.fn(() => instance) },
  };
});

import axios from 'axios';
import './client';

const createOptions = axios.create.mock.calls[0][0];
const client = axios.create.mock.results[0].value;
const attachToken = client.interceptors.request.use.mock.calls[0][0];
const handleFailure = client.interceptors.response.use.mock.calls[0][1];

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  window.localStorage.clear();
});

test('adds the stored JWT bearer token to same-origin API request configuration', () => {
  window.localStorage.setItem('vitalsense.token', 'session-jwt');
  const config = attachToken({ headers: {} });

  expect(config.headers.Authorization).toBe('Bearer session-jwt');
  expect(createOptions).toEqual(expect.objectContaining({ baseURL: '/api', timeout: 45000 }));
});

test('signals an expired protected session but leaves public auth failures alone', async () => {
  window.localStorage.setItem('vitalsense.token', 'expired-jwt');
  const unauthorized = jest.fn();
  window.addEventListener('vitalsense:unauthorized', unauthorized);
  const protectedError = {
    message: 'Request failed with status code 401',
    config: { url: '/profile' },
    response: { status: 401, data: { message: 'Session expired.' } },
  };

  await expect(handleFailure(protectedError)).rejects.toBe(protectedError);
  expect(protectedError.userMessage).toBe('Session expired.');
  expect(unauthorized).toHaveBeenCalledTimes(1);

  const loginError = { ...protectedError, config: { url: '/auth/login' } };
  await expect(handleFailure(loginError)).rejects.toBe(loginError);
  expect(unauthorized).toHaveBeenCalledTimes(1);
  window.removeEventListener('vitalsense:unauthorized', unauthorized);
});
