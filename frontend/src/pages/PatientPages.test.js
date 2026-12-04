jest.mock('../api', () => ({
  api: {
    auth: { login: jest.fn(), register: jest.fn(), me: jest.fn() },
    profile: { get: jest.fn(), update: jest.fn() },
    vitals: { list: jest.fn(), latest: jest.fn(), trends: jest.fn(), baseline: jest.fn(), create: jest.fn(), exportCsv: jest.fn() },
    predictions: { list: jest.fn(), latest: jest.fn(), run: jest.fn(), batch: jest.fn() },
    reminders: { list: jest.fn(), create: jest.fn(), get: jest.fn(), update: jest.fn(), deactivate: jest.fn(), markDose: jest.fn() },
    alerts: { list: jest.fn(), markRead: jest.fn(), markAllRead: jest.fn() },
    assistant: { status: jest.fn(), chat: jest.fn() },
    summary: { visit: jest.fn(), visitPdf: jest.fn() },
    health: { get: jest.fn() },
  },
  getApiError: (error, fallback = 'Something went wrong.') => error?.response?.data?.message || error?.message || fallback,
  getFieldErrors: (error) => error?.fieldErrors || {},
}));
jest.mock('../auth/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../realtime/RealtimeContext', () => ({ useRealtime: jest.fn() }));
jest.mock('../components/AppShell', () => ({ ThemeButton: () => null }));
jest.mock('../components/TrendChart', () => ({ __esModule: true, default: () => 'Trend chart' }));

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import QRCode from 'qrcode';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../realtime/RealtimeContext';
import LoginPage from './LoginPage';
import RegisterPage from './RegisterPage';
import DashboardPage from './DashboardPage';
import VitalsPage from './VitalsPage';
import PredictPage from './PredictPage';
import RemindersPage from './RemindersPage';
import AlertsPage from './AlertsPage';
import EmergencyQRPage from './EmergencyQRPage';
import AssistantPage from './AssistantPage';
import ProfilePage from './ProfilePage';
import NotFoundPage from './NotFoundPage';

jest.spyOn(QRCode, 'toDataURL');

const reading = {
  _id: 'reading-1',
  recordedAt: '2026-12-01T08:00:00.000Z',
  systolic: 118,
  diastolic: 76,
  glucose: 98,
  heartRate: 72,
  spo2: 98,
  temperature: 98.6,
  weight: 64,
  abnormalities: [],
};

const trendResponse = {
  points: [
    { recordedAt: '2026-11-30T08:00:00.000Z', systolic: 120 },
    { recordedAt: '2026-12-01T08:00:00.000Z', systolic: 118 },
  ],
  statistics: { systolic: { latest: 118, average: 119, dataPoints: 2, change: -2 } },
  trendSignals: [],
  trendMethod: 'dated readings',
};

const baselineResponse = {
  metrics: [
    {
      metric: 'heartRate', label: 'Heart rate', unit: 'bpm', status: 'within_baseline',
      dataPoints: 6, requiredDataPoints: 5,
      baseline: { median: 71.5, usualLow: 68.5, usualHigh: 74.5, sampleCount: 6, spanDays: 5 },
      latest: { value: 71, recordedAt: '2026-12-01T08:00:00.000Z' },
      recentTrend: { direction: 'stable' },
      applicationReferenceRange: '60-100 bpm',
      message: 'Your heart rate is close to your personal baseline.',
    },
  ],
  summary: { totalMetrics: 1, establishedBaselines: 1, unusualMetrics: [], hasUnusualDeviation: false },
  minimumReadings: 5,
  method: 'Personal baseline = median of your own readings.',
  disclaimer: 'Not a disease diagnosis.',
};

function renderPage(Page, initialEntry = '/page') {
  return render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }} initialEntries={[initialEntry]}><Page /></MemoryRouter>);
}

beforeEach(() => {
  Object.values(api).forEach((resource) => Object.values(resource).forEach((request) => {
    request.mockReset();
    request.mockResolvedValue({});
  }));
  useAuth.mockReturnValue({
    user: { name: 'Asha Rao', email: 'asha@example.test' },
    login: jest.fn().mockResolvedValue({}),
    register: jest.fn().mockResolvedValue({}),
    logout: jest.fn(),
    setUser: jest.fn(),
  });
  useRealtime.mockReturnValue({
    socketStatus: 'offline', unreadCount: 0, setUnreadCount: jest.fn(),
    toasts: [], dismissToast: jest.fn(), lastAlert: null,
  });
  QRCode.toDataURL.mockReset().mockResolvedValue('data:image/png;base64,test-qr');
});

test('login and registration submit only the entered credentials to their auth actions', async () => {
  const login = jest.fn().mockResolvedValue({});
  useAuth.mockReturnValue({ login, register: jest.fn(), user: null });
  const loginRender = renderPage(LoginPage, '/login');
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'patient@example.test' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'SafePass123' } });
  fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
  await waitFor(() => expect(login).toHaveBeenCalledWith({ email: 'patient@example.test', password: 'SafePass123' }));
  loginRender.unmount();

  const register = jest.fn().mockResolvedValue({});
  useAuth.mockReturnValue({ login: jest.fn(), register, user: null });
  renderPage(RegisterPage, '/register');
  fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Asha Rao' } });
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'asha@example.test' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'SafePass123' } });
  fireEvent.click(screen.getByRole('button', { name: /create account/i }));
  await waitFor(() => expect(register).toHaveBeenCalledWith({ name: 'Asha Rao', email: 'asha@example.test', password: 'SafePass123' }));
});

test('dashboard loads and presents only the API reading data with empty-state copy', async () => {
  api.vitals.latest.mockResolvedValue({ hasData: true, reading });
  api.vitals.trends.mockResolvedValue({ points: [], statistics: {}, trendSignals: [] });
  api.predictions.latest.mockResolvedValue({ hasData: false, batch: null });
  api.alerts.list.mockResolvedValue({ alerts: [], unreadCount: 0, totalCount: 0 });

  renderPage(DashboardPage, '/dashboard');

  expect(await screen.findByText('118/76')).toBeInTheDocument();
  expect(screen.getByText('No trend data yet')).toBeInTheDocument();
  expect(screen.getByText('No model estimate yet')).toBeInTheDocument();
  expect(screen.getByText('Experimental')).toBeInTheDocument();
  expect(api.vitals.latest).toHaveBeenCalledTimes(1);
  expect(api.vitals.trends).toHaveBeenCalledWith({ days: 14, metric: 'systolic' });
  expect(api.alerts.list).toHaveBeenCalledWith({ limit: 5 });
});

test('vitals loads a dated trend and submits only measurements entered by the patient', async () => {
  api.vitals.list.mockResolvedValue({ readings: [reading] });
  api.vitals.trends.mockResolvedValue(trendResponse);
  api.vitals.create.mockResolvedValue({ reading, abnormalities: [] });

  renderPage(VitalsPage, '/vitals');

  expect(await screen.findByText('Personal trend')).toBeInTheDocument();
  expect(await screen.findByText('Trend chart')).toBeInTheDocument();
  await waitFor(() => expect(api.vitals.baseline).toHaveBeenCalledWith({ days: 365 }));
  fireEvent.change(screen.getByLabelText(/Systolic pressure/), { target: { value: '121' } });
  fireEvent.change(screen.getByLabelText(/Diastolic pressure/), { target: { value: '79' } });
  fireEvent.click(screen.getByRole('button', { name: /save reading/i }));

  await waitFor(() => expect(api.vitals.create).toHaveBeenCalledWith({ systolic: 121, diastolic: 79 }));
  expect(await screen.findByText('Reading saved.')).toBeInTheDocument();
});

test('vitals renders the personal baseline returned by the API', async () => {
  api.vitals.list.mockResolvedValue({ readings: [reading] });
  api.vitals.trends.mockResolvedValue(trendResponse);
  api.vitals.baseline.mockResolvedValue(baselineResponse);

  renderPage(VitalsPage, '/vitals');

  expect(await screen.findByText('Personal baseline')).toBeInTheDocument();
  expect(await screen.findByText('Within your range')).toBeInTheDocument();
  expect(await screen.findByText('71.5 bpm')).toBeInTheDocument();
});

test('vitals states how many readings differ from the personal baseline after saving', async () => {
  api.vitals.list.mockResolvedValue({ readings: [reading] });
  api.vitals.trends.mockResolvedValue(trendResponse);
  api.vitals.baseline.mockResolvedValue(baselineResponse);
  api.vitals.create.mockResolvedValue({
    reading,
    abnormalities: [],
    baselineProcessing: { status: 'complete', created: 1, unusualMetrics: ['spo2'] },
  });

  renderPage(VitalsPage, '/vitals');
  fireEvent.change(screen.getByLabelText(/Systolic pressure/), { target: { value: '121' } });
  fireEvent.click(screen.getByRole('button', { name: /save reading/i }));

  expect(await screen.findByText(/1 difference from your personal baseline/i)).toBeInTheDocument();
});

test('a baseline failure does not break the rest of the vitals page', async () => {
  api.vitals.list.mockResolvedValue({ readings: [reading] });
  api.vitals.trends.mockResolvedValue(trendResponse);
  api.vitals.baseline.mockRejectedValue(new Error('Baseline service unavailable.'));

  renderPage(VitalsPage, '/vitals');

  // The trend still renders and the baseline panel reports its own error.
  expect(await screen.findByText('Personal trend')).toBeInTheDocument();
  expect(await screen.findByText('Baseline service unavailable.')).toBeInTheDocument();
});

test('vitals downloads the doctor visit summary as a PDF', async () => {
  api.vitals.list.mockResolvedValue({ readings: [reading] });
  api.vitals.trends.mockResolvedValue(trendResponse);
  api.vitals.baseline.mockResolvedValue(baselineResponse);
  api.summary.visitPdf.mockResolvedValue({ data: new Blob(['%PDF-1.3'], { type: 'application/pdf' }) });

  const createObjectURL = jest.fn().mockReturnValue('blob:summary');
  const revokeObjectURL = jest.fn();
  global.URL.createObjectURL = createObjectURL;
  global.URL.revokeObjectURL = revokeObjectURL;

  renderPage(VitalsPage, '/vitals');
  const summaryButton = await screen.findByRole('button', { name: /visit summary pdf/i });
  // The action unlocks once readings have loaded.
  await waitFor(() => expect(summaryButton).toBeEnabled());
  fireEvent.click(summaryButton);

  await waitFor(() => expect(api.summary.visitPdf).toHaveBeenCalledWith({ days: 30 }));
  expect(createObjectURL).toHaveBeenCalled();
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:summary');
});

test('vitals reports a visit summary failure without breaking the page', async () => {
  api.vitals.list.mockResolvedValue({ readings: [reading] });
  api.vitals.trends.mockResolvedValue(trendResponse);
  api.vitals.baseline.mockResolvedValue(baselineResponse);
  api.summary.visitPdf.mockRejectedValue({ response: { data: { message: 'Summary generation failed.' } } });

  renderPage(VitalsPage, '/vitals');
  const summaryButton = await screen.findByRole('button', { name: /visit summary pdf/i });
  await waitFor(() => expect(summaryButton).toBeEnabled());
  fireEvent.click(summaryButton);

  expect(await screen.findByText('Summary generation failed.')).toBeInTheDocument();
  // The rest of the page still works.
  expect(screen.getByText('Personal trend')).toBeInTheDocument();
});

test('the visit summary action is disabled until a reading exists', async () => {
  api.vitals.list.mockResolvedValue({ readings: [] });
  api.vitals.trends.mockResolvedValue({ points: [], statistics: { systolic: null }, trendSignals: [] });
  api.vitals.baseline.mockResolvedValue({ metrics: [], summary: { unusualMetrics: [] }, minimumReadings: 5 });

  renderPage(VitalsPage, '/vitals');
  const button = await screen.findByRole('button', { name: /visit summary pdf/i });
  await waitFor(() => expect(button).toBeDisabled());
});

test('vitals presents an API error and retry affordance rather than fabricating readings', async () => {
  api.vitals.list.mockRejectedValue(new Error('Backend unavailable.'));
  api.vitals.trends.mockRejectedValue(new Error('Backend unavailable.'));

  renderPage(VitalsPage, '/vitals');

  expect((await screen.findAllByText('Backend unavailable.')).length).toBeGreaterThan(0);
  const retryButtons = await screen.findAllByRole('button', { name: 'Try again' });
  fireEvent.click(retryButtons[0]);
  await waitFor(() => expect(api.vitals.list).toHaveBeenCalledTimes(2));
});

test('prediction page shows saved model output and runs with a selected patient-owned reading', async () => {
  api.predictions.latest.mockResolvedValue({ hasData: true, batch: {
    batchId: 'batch-1', healthRiskScore: 20.5, healthRiskCategory: 'low', generatedAt: '2026-12-01T08:10:00.000Z',
    predictions: [{ diseaseKey: 'diabetes', probability: 20.5, riskLevel: 'low', modelUsed: 'diabetes-model' }],
  } });
  api.vitals.list.mockResolvedValue({ readings: [reading] });
  api.predictions.list.mockResolvedValue({ predictions: [] });
  api.predictions.run.mockResolvedValue({
    batchId: 'batch-2', healthRiskScore: 18.2, healthRiskCategory: 'low', generatedAt: '2026-12-01T08:15:00.000Z',
    predictions: [{ diseaseKey: 'diabetes', probability: 18.2, riskLevel: 'low', modelUsed: 'diabetes-model' }],
  });

  renderPage(PredictPage, '/predict');

  expect((await screen.findAllByText('20.5 %')).length).toBeGreaterThan(0);
  expect(screen.getByText(/trained on synthetic demonstration data and have not been clinically validated/i)).toBeInTheDocument();
  expect(screen.getByText('EXPERIMENTAL OVERALL MODEL SCORE')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByLabelText('Vitals input')).toHaveValue('reading-1'));
  fireEvent.click(screen.getByRole('button', { name: /run prediction/i }));
  await waitFor(() => expect(api.predictions.run).toHaveBeenCalledWith({ vitalsId: 'reading-1' }));
  expect(await screen.findByText('A new model result batch was saved to your account.')).toBeInTheDocument();
});

test('reminders page loads dose history and sends a taken status to the reminder API', async () => {
  const reminder = {
    _id: 'reminder-1', medicineName: 'Medicine A', dosage: '1 tablet', frequency: 'once_daily',
    reminderTimes: ['08:00'], startDate: '2026-12-01T00:00:00.000Z', endDate: null, active: true,
    history: [{ scheduledFor: '2026-12-01T08:00:00.000Z', status: 'pending' }], lastDose: null,
    nextScheduledFor: '2026-12-02T08:00:00.000Z',
  };
  api.reminders.list.mockResolvedValue({ reminders: [reminder] });
  api.reminders.markDose.mockResolvedValue({ dose: { status: 'taken' } });

  renderPage(RemindersPage, '/reminders');
  expect(await screen.findByText('Medicine A')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /taken/i }));

  await waitFor(() => expect(api.reminders.markDose).toHaveBeenCalledWith('reminder-1', {
    scheduledFor: '2026-12-01T08:00:00.000Z', status: 'taken',
  }));
  expect(await screen.findByText('Dose marked taken.')).toBeInTheDocument();
});

test('alerts page updates a saved unread notification through the read endpoint', async () => {
  const alert = { _id: 'alert-1', type: 'abnormal_vital', severity: 'warning', message: 'Review this reading.', read: false, createdAt: '2026-12-01T08:00:00.000Z' };
  api.alerts.list.mockResolvedValue({ alerts: [alert], unreadCount: 1, totalCount: 1 });
  api.alerts.markRead.mockResolvedValue({ alert: { ...alert, read: true }, unreadCount: 0 });

  renderPage(AlertsPage, '/alerts');
  expect(await screen.findByText('Review this reading.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Mark alert as read' }));
  await waitFor(() => expect(api.alerts.markRead).toHaveBeenCalledWith('alert-1'));
  expect(await screen.findByText('0')).toBeInTheDocument();
});

test('emergency QR encodes only the selected populated profile fields locally', async () => {
  api.profile.get.mockResolvedValue({ user: {
    name: 'Meera Rao', age: 34, bloodGroup: 'O+', allergies: ['Pollen'], existingConditions: ['Asthma'],
    currentMedications: [{ name: 'Medicine A', dosage: '1 tablet' }], emergencyContact: { name: 'Kiran Rao', relation: 'Sibling', phone: '+91 90000 11111' },
  } });

  renderPage(EmergencyQRPage, '/emergency');

  expect(await screen.findByAltText(/QR code generated/)).toHaveAttribute('src', 'data:image/png;base64,test-qr');
  expect(QRCode.toDataURL).toHaveBeenCalledWith(expect.stringContaining('Name: Meera Rao'), expect.objectContaining({ width: 320 }));
  expect(screen.getByText(/Emergency contact: Kiran Rao/)).toBeInTheDocument();
});

test('assistant supports new chat without empty entries, attach health context, dataUsed, and retry', async () => {
  localStorage.clear();
  api.assistant.status.mockResolvedValue({ available: true });
  api.assistant.chat
    .mockRejectedValueOnce(new Error('Temporary error'))
    .mockResolvedValueOnce({
      available: true,
      reply: 'Normal resting blood pressure is around **120/80 mmHg**.',
      disclaimer: 'Educational only.',
      healthContextIncluded: true,
      dataUsed: ['Latest vital signs record'],
    });

  renderPage(AssistantPage, '/assistant');
  expect(await screen.findByText('How can I help you today?')).toBeInTheDocument();

  const toggle = screen.getByRole('switch', { name: /Attach Health Context/i });
  expect(toggle).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-checked', 'true');

  const input = screen.getByLabelText('Message input');
  fireEvent.change(input, { target: { value: 'What is normal BP?' } });
  fireEvent.click(screen.getByLabelText('Send message'));

  expect(await screen.findByRole('button', { name: /Retry/i })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

  expect(await screen.findByText(/120\/80 mmHg/i)).toBeInTheDocument();
  expect(screen.getByText('Health context used')).toBeInTheDocument();
  expect(screen.getByText('Latest vital signs record')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /New chat/i }));
  expect(await screen.findByText('How can I help you today?')).toBeInTheDocument();
});

test('profile loads account fields and saves only values supported by the profile API', async () => {
  const profile = { _id: 'patient-1', name: 'Asha Rao', email: 'asha@example.test', age: 35, allergies: ['Pollen'], existingConditions: [], currentMedications: [], emergencyContact: { name: '', phone: '', relation: '' } };
  api.profile.get.mockResolvedValue({ user: profile });
  api.profile.update.mockResolvedValue({ user: { ...profile, name: 'Asha N. Rao' } });

  renderPage(ProfilePage, '/profile');
  const nameField = await screen.findByLabelText('Full name');
  fireEvent.change(nameField, { target: { value: 'Asha N. Rao' } });
  fireEvent.click(screen.getByRole('button', { name: /save profile/i }));

  await waitFor(() => expect(api.profile.update).toHaveBeenCalledWith(expect.objectContaining({
    name: 'Asha N. Rao', allergies: ['Pollen'], existingConditions: [], currentMedications: [],
    emergencyContact: { name: '', phone: '', relation: '' },
  })));
  expect(await screen.findByText('Your profile was saved.')).toBeInTheDocument();
});

test('unknown routes provide a clear return path', () => {
  renderPage(NotFoundPage, '/missing');
  expect(screen.getByText("This page isn't in your health space.")).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /return to vitalsense/i })).toHaveAttribute('href', '/');
});
