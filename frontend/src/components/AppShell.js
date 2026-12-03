import React, { useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Activity,
  Bell,
  BrainCircuit,
  ChevronRight,
  FileText,
  HeartPulse,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageCircle,
  Moon,
  Pill,
  QrCode,
  ShieldCheck,
  Sun,
  UserRound,
  X,
} from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../realtime/RealtimeContext';
import { useTheme } from '../theme/ThemeContext';

const NAV_ITEMS = [
  { label: 'Overview', to: '/dashboard', icon: LayoutDashboard },
  { label: 'Vitals', to: '/vitals', icon: Activity },
  { label: 'Predictions', to: '/predict', icon: BrainCircuit },
  { label: 'Reports', to: '/reports', icon: FileText },
  { label: 'Reminders', to: '/reminders', icon: Pill },
  { label: 'Alerts', to: '/alerts', icon: Bell },
  { label: 'Emergency QR', to: '/emergency', icon: QrCode },
  { label: 'Assistant', to: '/assistant', icon: MessageCircle },
];

const ROUTE_TITLES = {
  '/dashboard': 'Your health overview',
  '/vitals': 'Vitals',
  '/predict': 'Risk insights',
  '/reports': 'Health reports',
  '/reminders': 'Medication reminders',
  '/alerts': 'Your alerts',
  '/emergency': 'Emergency profile',
  '/assistant': 'Health assistant',
  '/profile': 'Your profile',
};

function initials(name, email) {
  const value = String(name || email || '').trim();
  if (!value) return 'VS';
  return value.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
}

function ThemeButton({ compact = false }) {
  const { theme, toggleTheme } = useTheme();
  const Icon = theme === 'dark' ? Sun : Moon;
  return (
    <button type="button" className={`icon-button theme-toggle ${compact ? 'theme-toggle-compact' : ''}`} onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`} title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}>
      <Icon size={18} />
    </button>
  );
}

function Sidebar({ open, onNavigate }) {
  const { user } = useAuth();
  const { unreadCount } = useRealtime();
  const navClass = ({ isActive }) => `nav-link ${isActive ? 'nav-link-active' : ''}`;

  return (
    <>
      {open && <button type="button" className="sidebar-scrim" aria-label="Close navigation" onClick={onNavigate} />}
      <aside className={`sidebar ${open ? 'sidebar-open' : ''}`} aria-label="Primary navigation">
        <div className="brand-lockup">
          <div className="brand-mark"><HeartPulse size={21} strokeWidth={2.5} /></div>
          <div className="brand-text"><strong>VitalSense</strong><span>PRO · PATIENT PORTAL</span></div>
          <button type="button" className="icon-button sidebar-close" onClick={onNavigate} aria-label="Close navigation"><X size={18} /></button>
        </div>

        <div className="sidebar-section-label">YOUR SPACE</div>
        <nav className="primary-nav">
          {NAV_ITEMS.map(({ label, to, icon: Icon }) => (
            <NavLink key={to} to={to} className={navClass} onClick={onNavigate}>
              <Icon size={18} strokeWidth={1.9} aria-hidden="true" />
              <span>{label}</span>
              {to === '/alerts' && unreadCount > 0 && <span className="nav-count">{unreadCount > 99 ? '99+' : unreadCount}</span>}
              {to === '/alerts' && unreadCount === 0 && <span className="nav-link-chevron"><ChevronRight size={14} /></span>}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-lower">
          <div className="privacy-card">
            <div className="privacy-icon"><ShieldCheck size={18} /></div>
            <div><strong>Your data stays yours</strong><span>Private, patient-scoped access</span></div>
          </div>
          <NavLink to="/profile" className={({ isActive }) => `profile-nav ${isActive ? 'profile-nav-active' : ''}`} onClick={onNavigate}>
            <div className="avatar avatar-small">{initials(user?.name, user?.email)}</div>
            <div className="profile-nav-info"><strong>{user?.name || 'Patient profile'}</strong><span>{user?.email || 'Manage your account'}</span></div>
            <UserRound size={16} className="profile-nav-icon" />
          </NavLink>
        </div>
      </aside>
    </>
  );
}

export default function AppShell() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { user, logout } = useAuth();
  const { socketStatus, toasts, dismissToast } = useRealtime();
  const location = useLocation();
  const pageTitle = ROUTE_TITLES[location.pathname] || 'VitalSense Pro';

  return (
    <div className="app-shell">
      <Sidebar open={menuOpen} onNavigate={() => setMenuOpen(false)} />
      <div className="main-column">
        <header className="topbar">
          <div className="topbar-leading">
            <button type="button" className="icon-button mobile-menu-button" onClick={() => setMenuOpen((v) => !v)} aria-label="Toggle navigation" aria-expanded={menuOpen}><Menu size={20} /></button>
            <div>
              <div className="topbar-kicker">PATIENT PORTAL</div>
              <div className="topbar-title">{pageTitle}</div>
            </div>
          </div>
          <div className="topbar-actions">
            <div className={`connection-state connection-${socketStatus}`} title={socketStatus === 'connected' ? 'Live alert connection is active' : 'Live alert connection is not connected'}>
              <span className="connection-dot" />
              <span>{socketStatus === 'connected' ? 'Live' : socketStatus === 'connecting' ? 'Connecting' : 'Offline'}</span>
            </div>
            <Link to="/alerts" className="icon-button topbar-alert-button" aria-label="Open alerts"><Bell size={18} /><span className="mobile-alert-label">Alerts</span></Link>
            <ThemeButton />
            <div className="topbar-user">
              <div className="avatar">{initials(user?.name, user?.email)}</div>
              <div className="topbar-user-copy"><strong>{user?.name || 'Patient'}</strong><span>Personal health space</span></div>
            </div>
            <button type="button" className="icon-button logout-button" onClick={logout} aria-label="Sign out" title="Sign out"><LogOut size={18} /></button>
          </div>
        </header>

        <main className="page-content" id="main-content"><Outlet /></main>
        <footer className="app-footer">
          <span>VitalSense Pro</span><span className="footer-dot">·</span><span>Decision support, not a diagnosis</span>
        </footer>
      </div>

      <div className="toast-stack" aria-live="polite" aria-relevant="additions">
        {toasts.map(({ id, alert }) => (
          <div className="live-toast" key={id}>
            <div className="toast-indicator"><Bell size={16} /></div>
            <Link to="/alerts" className="toast-copy" onClick={() => dismissToast(id)}>
              <strong>New health alert</strong><span>{alert?.message || 'An alert is ready to review.'}</span>
            </Link>
            <button type="button" className="icon-button toast-dismiss" aria-label="Dismiss alert notification" onClick={() => dismissToast(id)}><X size={15} /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

export { ThemeButton };
