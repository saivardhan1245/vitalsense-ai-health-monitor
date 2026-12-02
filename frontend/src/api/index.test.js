jest.mock('./client', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    delete: jest.fn(),
  },
}));

import http from './client';
import { api, getApiError, getFieldErrors } from './index';

beforeEach(() => {
  jest.clearAllMocks();
  http.get.mockResolvedValue({ data: {} });
  http.post.mockResolvedValue({ data: {} });
  http.put.mockResolvedValue({ data: {} });
  http.delete.mockResolvedValue({ data: {} });
});

test('auth helpers use the existing patient session endpoints', async () => {
  const credentials = { email: 'patient@example.test', password: 'SafePass123' };
  http.post.mockResolvedValueOnce({ data: { token: 'jwt', user: { name: 'Patient' } } });

  await expect(api.auth.login(credentials)).resolves.toEqual({ token: 'jwt', user: { name: 'Patient' } });
  expect(http.post).toHaveBeenCalledWith('/auth/login', credentials);

  await api.auth.me();
  expect(http.get).toHaveBeenCalledWith('/auth/me');
});

test('profile helpers read and update the current authenticated profile resource', async () => {
  const patch = { name: 'Patient Name', allergies: [] };
  await api.profile.get();
  await api.profile.update(patch);
  expect(http.get).toHaveBeenCalledWith('/profile');
  expect(http.put).toHaveBeenCalledWith('/profile', patch);
});

test('vitals and prediction helpers preserve the documented query and payload shapes', async () => {
  await api.vitals.list({ limit: 20 });
  await api.vitals.trends({ days: 30, metric: 'systolic' });
  await api.vitals.create({ systolic: 118, diastolic: 76 });
  await api.predictions.run({ vitalsId: 'reading-1' });

  expect(http.get).toHaveBeenNthCalledWith(1, '/vitals', { params: { limit: 20 } });
  expect(http.get).toHaveBeenNthCalledWith(2, '/vitals/trends', { params: { days: 30, metric: 'systolic' } });
  expect(http.post).toHaveBeenNthCalledWith(1, '/vitals', { systolic: 118, diastolic: 76 });
  expect(http.post).toHaveBeenNthCalledWith(2, '/predictions/run', { vitalsId: 'reading-1' });
});

test('report upload sends one file and private report identifiers are URL encoded', async () => {
  const file = new File(['%PDF-1.4 test'], 'lab report.pdf', { type: 'application/pdf' });
  await api.reports.upload(file);
  const form = http.post.mock.calls[0][1];
  expect(form).toBeInstanceOf(FormData);
  expect(form.get('file').name).toBe(file.name);

  await api.reports.get('report/id');
  await api.reports.download('report/id');
  await api.reports.remove('report/id');
  expect(http.get).toHaveBeenCalledWith('/reports/report%2Fid');
  expect(http.get).toHaveBeenCalledWith('/reports/report%2Fid/download', { responseType: 'blob' });
  expect(http.delete).toHaveBeenCalledWith('/reports/report%2Fid');
});

test('reminder, alert and assistant helpers target only the existing API routes', async () => {
  await api.reminders.markDose('reminder-1', { scheduledFor: '2026-12-01T08:00:00.000Z', status: 'taken' });
  await api.reminders.deactivate('reminder-1');
  await api.alerts.markRead('alert-1');
  await api.alerts.markAllRead();
  await api.assistant.chat({ message: 'What does this term mean?', includeHealthContext: false });

  expect(http.post).toHaveBeenCalledWith('/reminders/reminder-1/doses', { scheduledFor: '2026-12-01T08:00:00.000Z', status: 'taken' });
  expect(http.delete).toHaveBeenCalledWith('/reminders/reminder-1');
  expect(http.put).toHaveBeenCalledWith('/alerts/alert-1/read');
  expect(http.put).toHaveBeenCalledWith('/alerts/read-all');
  expect(http.post).toHaveBeenCalledWith('/assistant/chat', { message: 'What does this term mean?', includeHealthContext: false });
});

test('API errors and field details are surfaced without inventing values', () => {
  expect(getApiError({ response: { data: { message: 'Not available.' } } })).toBe('Not available.');
  expect(getApiError({ code: 'ERR_NETWORK' })).toMatch(/could not be reached/i);
  expect(getFieldErrors({ response: { data: { details: [{ field: 'age', message: 'Age is invalid.' }] } } })).toEqual({ age: 'Age is invalid.' });
  expect(getFieldErrors({ response: { data: { details: 'invalid' } } })).toEqual({});
});
