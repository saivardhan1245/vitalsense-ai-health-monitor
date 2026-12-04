import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Bell, Check, CheckCheck, Gauge, HeartPulse, Pill, TrendingUp } from 'lucide-react';
import { api, getApiError } from '../api';
import { Badge, Button, EmptyBlock, ErrorBlock, formatDateTime, LoadingBlock, Notice, PageHeading, Panel, PanelTitle, severityTone } from '../components/ui';
import { useRealtime } from '../realtime/RealtimeContext';

const TYPE_LABELS = {
  abnormal_vital: 'Vital reading',
  worsening_trend: 'Trend signal',
  high_ml_risk: 'Model insight',
  personal_baseline_deviation: 'Personal baseline',
  medicine_reminder: 'Medication reminder',
};

const TYPE_ICONS = {
  abnormal_vital: Activity,
  worsening_trend: TrendingUp,
  high_ml_risk: HeartPulse,
  personal_baseline_deviation: Gauge,
  medicine_reminder: Pill,
};

export default function AlertsPage() {
  const [alerts, setAlerts] = useState([]);
  const [unreadCount, setPageUnreadCount] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [severity, setSeverity] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const { lastAlert, setUnreadCount } = useRealtime();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const params = { limit: 100 };
    if (severity) params.severity = severity;
    if (unreadOnly) params.unread = true;
    try {
      const response = await api.alerts.list(params);
      setAlerts(response.alerts || []);
      setPageUnreadCount(response.unreadCount || 0);
      setTotalCount(response.totalCount || 0);
      setUnreadCount(response.unreadCount || 0);
    } catch (requestError) {
      setError(getApiError(requestError, 'Your alerts could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, [severity, unreadOnly, setUnreadCount]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!lastAlert?._liveId) return;
    const alreadyPresent = alerts.some((item) => String(item._id || item._liveId) === String(lastAlert._id || lastAlert._liveId));
    const matchesSeverity = !severity || String(lastAlert.severity).toLowerCase() === severity;
    const matchesUnread = !unreadOnly || lastAlert.read === false;
    if (alreadyPresent || !matchesSeverity || !matchesUnread) return;
    setAlerts((current) => [lastAlert, ...current.filter((item) => String(item._id || item._liveId) !== String(lastAlert._id || lastAlert._liveId))].slice(0, 100));
    setPageUnreadCount((count) => count + (lastAlert.read ? 0 : 1));
    setTotalCount((count) => count + 1);
  }, [lastAlert, alerts, severity, unreadOnly]);

  async function markRead(alert) {
    setBusyId(String(alert._id));
    setError('');
    try {
      const response = await api.alerts.markRead(alert._id);
      setAlerts((current) => current.map((item) => String(item._id) === String(alert._id) ? response.alert : item));
      setPageUnreadCount(response.unreadCount || 0);
      setUnreadCount(response.unreadCount || 0);
    } catch (requestError) {
      setError(getApiError(requestError, 'The alert could not be updated.'));
    } finally {
      setBusyId('');
    }
  }

  async function markAllRead() {
    setBusyId('all');
    setError('');
    try {
      const response = await api.alerts.markAllRead();
      setAlerts((current) => unreadOnly ? [] : current.map((alert) => ({ ...alert, read: true })));
      setPageUnreadCount(response.unreadCount || 0);
      setUnreadCount(response.unreadCount || 0);
    } catch (requestError) {
      setError(getApiError(requestError, 'Unread alerts could not be updated.'));
    } finally {
      setBusyId('');
    }
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="PERSONAL NOTIFICATIONS" title="Alerts" subtitle="Review notifications saved for your account. New health alerts can also arrive live while you're signed in." action={<Button variant="secondary" onClick={markAllRead} disabled={busyId === 'all' || unreadCount === 0}><CheckCheck size={16} />{busyId === 'all' ? 'Updating…' : 'Mark all read'}</Button>} />
      {error && <Notice tone="error" title="Alert request failed">{error}</Notice>}

      <Panel className="alerts-toolbar">
        <div className="alerts-counts"><div><strong>{totalCount}</strong><span>Total alerts</span></div><div><strong>{unreadCount}</strong><span>Unread</span></div></div>
        <div className="alerts-filters"><label htmlFor="alert-severity">Severity<select id="alert-severity" value={severity} onChange={(event) => setSeverity(event.target.value)}><option value="">All severities</option><option value="info">Info</option><option value="warning">Warning</option><option value="critical">Critical</option></select></label><label className="toggle-control"><input type="checkbox" checked={unreadOnly} onChange={(event) => setUnreadOnly(event.target.checked)} /><span>Unread only</span></label></div>
      </Panel>

      <Panel>
        <PanelTitle title="Notification history" description="Alerts are decision-support messages and do not establish a diagnosis." action={<Badge tone="neutral">Showing {alerts.length}</Badge>} />
        {loading ? <LoadingBlock /> : error && alerts.length === 0 ? <ErrorBlock message={error} onRetry={load} /> : alerts.length === 0 ? <EmptyBlock icon={Bell} title={unreadOnly ? 'No unread alerts' : 'No alerts to show'} description={unreadOnly ? 'You are all caught up for the selected filters.' : 'Alerts created from your recorded activity will appear here.'} /> : (
          <div className="alerts-list">{alerts.map((alert) => {
            const Icon = TYPE_ICONS[alert.type] || Bell;
            return <article className={`alert-card ${alert.read ? 'alert-card-read' : 'alert-card-unread'}`} key={alert._id || alert._liveId}>
              <div className={`alert-card-icon alert-icon-${severityTone(alert.severity)}`}><Icon size={18} /></div>
              <div className="alert-card-body"><div className="alert-card-meta"><span>{TYPE_LABELS[alert.type] || 'Health notification'}</span><span className="meta-separator">·</span><time>{formatDateTime(alert.createdAt)}</time>{!alert.read && <Badge tone="info">New</Badge>}</div><p>{alert.message}</p><div className="alert-card-footer"><Badge tone={severityTone(alert.severity)}>{alert.severity || 'info'}</Badge>{alert.meta?.field && <span>{alert.meta.field}{alert.meta.value != null ? ` · ${alert.meta.value}${alert.meta.unit ? ` ${alert.meta.unit}` : ''}` : ''}</span>}</div></div>
              {!alert.read && alert._id && <Button size="sm" variant="quiet" onClick={() => markRead(alert)} disabled={busyId === String(alert._id)} aria-label="Mark alert as read"><Check size={16} /> Mark read</Button>}
            </article>;
          })}</div>
        )}
      </Panel>

      <Notice tone="info" title="Live notifications">Live delivery requires a valid signed-in session and an active connection to the backend Socket.IO service. Alerts are also saved and can be reloaded from this page.</Notice>
    </div>
  );
}
