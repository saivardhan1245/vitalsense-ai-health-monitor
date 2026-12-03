jest.mock('../api', () => ({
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
import ReportsPage from './ReportsPage';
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
  fireEvent.change(screen.getByLabelText(/Systolic pressure/), { target: { value: '121' } });
  fireEvent.change(screen.getByLabelText(/Diastolic pressure/), { target: { value: '79' } });
  fireEvent.click(screen.getByRole('button', { name: /save reading/i }));

  await waitFor(() => expect(api.vitals.create).toHaveBeenCalledWith({ systolic: 121, diastolic: 79 }));
  expect(await screen.findByText('Reading saved.')).toBeInTheDocument();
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

test('reports page uploads a selected supported document and renders its server status', async () => {
  api.reports.list.mockResolvedValue({ reports: [] });
  api.reports.upload.mockResolvedValue({ report: {
    _id: 'report-1', fileName: 'lab report.pdf', fileType: 'pdf', fileSize: 2048,
    processingStatus: 'no_text', createdAt: '2026-12-01T08:00:00.000Z', summary: 'No readable text was extracted.', extractedParameters: [],
  } });
  renderPage(ReportsPage, '/reports');

  expect(await screen.findByText('No reports uploaded yet')).toBeInTheDocument();
  const file = new File(['%PDF-1.4 example'], 'lab report.pdf', { type: 'application/pdf' });
  fireEvent.change(screen.getByLabelText('Choose report file'), { target: { files: [file] } });

  expect(await screen.findByText('lab report.pdf')).toBeInTheDocument();
  expect(api.reports.upload).toHaveBeenCalledWith(file);
  expect(screen.getByText('No readable text')).toBeInTheDocument();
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
