import React from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth/AuthContext';
import AppShell from './components/AppShell';
import { LoadingBlock } from './components/ui';
import AlertsPage from './pages/AlertsPage';
import AssistantPage from './pages/AssistantPage';
import DashboardPage from './pages/DashboardPage';
import EmergencyQRPage from './pages/EmergencyQRPage';
import LoginPage from './pages/LoginPage';
import NotFoundPage from './pages/NotFoundPage';
import PredictPage from './pages/PredictPage';
import ProfilePage from './pages/ProfilePage';
import RegisterPage from './pages/RegisterPage';
import RemindersPage from './pages/RemindersPage';
import ReportsPage from './pages/ReportsPage';
import VitalsPage from './pages/VitalsPage';
import { RealtimeProvider } from './realtime/RealtimeContext';
import { ThemeProvider } from './theme/ThemeContext';

function RouteLoading() {
  return <div className="route-loading"><LoadingBlock label="Preparing your secure health space…" /></div>;
}

function ProtectedRoute() {
  const { user, ready } = useAuth();
  const location = useLocation();
  if (!ready) return <RouteLoading />;
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  return <Outlet />;
}

function PublicOnlyRoute() {
  const { user, ready } = useAuth();
  if (!ready) return <RouteLoading />;
  return user ? <Navigate to="/dashboard" replace /> : <Outlet />;
}

function IndexRoute() {
  const { user, ready } = useAuth();
  if (!ready) return <RouteLoading />;
  return <Navigate to={user ? '/dashboard' : '/login'} replace />;
}

function ApplicationRoutes() {
  return (
    <Routes>
      <Route path="/" element={<IndexRoute />} />
      <Route element={<PublicOnlyRoute />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
      </Route>
      <Route element={<ProtectedRoute />}>
        <Route element={<AppShell />}>
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/vitals" element={<VitalsPage />} />
          <Route path="/predict" element={<PredictPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/reminders" element={<RemindersPage />} />
          <Route path="/alerts" element={<AlertsPage />} />
          <Route path="/emergency" element={<EmergencyQRPage />} />
          <Route path="/assistant" element={<AssistantPage />} />
          <Route path="/profile" element={<ProfilePage />} />
        </Route>
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <ThemeProvider>
        <AuthProvider>
          <RealtimeProvider>
            <ApplicationRoutes />
          </RealtimeProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}
