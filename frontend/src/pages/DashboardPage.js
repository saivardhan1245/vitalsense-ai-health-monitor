import React, { useCallback, useEffect, useState } from 'react';
import { Activity, ArrowDownRight, ArrowRight, ArrowUpRight, Bell, BrainCircuit, Clock3, HeartPulse, Plus, ShieldCheck, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, getApiError } from '../api';
import TrendChart from '../components/TrendChart';
import { Badge, Button, EmptyBlock, ErrorBlock, formatDateTime, formatMetric, LoadingBlock, PageHeading, Panel, PanelTitle, severityTone } from '../components/ui';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../realtime/RealtimeContext';

function MetricTile({ label, value, unit, icon: Icon, tone = 'teal', footnote, loading }) {
  return (
    <Panel className="metric-tile">
      <div className={`metric-icon metric-icon-${tone}`}><Icon size={18} strokeWidth={1.9} /></div>
      <div className="metric-label">{label}</div>
      <div className="metric-value">{loading ? <span className="skeleton skeleton-value" /> : <>{value}<small>{unit}</small></>}</div>
      <div className="metric-footnote">{footnote}</div>
    </Panel>
  );
}

function greetingName(name) {
  const value = String(name || '').trim();
  return value ? value.split(/\s+/)[0] : 'there';
}

function timeOfDay() {
  const hour = new Date().getHours();
  if (hour < 12) return 'morning';
  return hour < 18 ? 'afternoon' : 'evening';
}

export default function DashboardPage() {
  const { user } = useAuth();
  const { setUnreadCount, lastAlert } = useRealtime();
  const [refreshKey, setRefreshKey] = useState(0);
  const [vitals, setVitals] = useState(null);
  const [trend, setTrend] = useState(null);
  const [prediction, setPrediction] = useState(null);
  const [alerts, setAlerts] = useState(null);
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setErrors({});
    const results = await Promise.allSettled([
      api.vitals.latest(),
      api.vitals.trends({ days: 14, metric: 'systolic' }),
      api.predictions.latest(),
      api.alerts.list({ limit: 5 }),
    ]);
    const [vitalsResult, trendResult, predictionResult, alertResult] = results;
    if (vitalsResult.status === 'fulfilled') setVitals(vitalsResult.value);
    if (trendResult.status === 'fulfilled') setTrend(trendResult.value);
    if (predictionResult.status === 'fulfilled') setPrediction(predictionResult.value);
    if (alertResult.status === 'fulfilled') {
      setAlerts(alertResult.value);
      setUnreadCount(alertResult.value.unreadCount || 0);
    }
    const failed = {};
    results.forEach((result, index) => {
      if (result.status === 'rejected') failed[['vitals', 'trend', 'prediction', 'alerts'][index]] = getApiError(result.reason);
    });
    setErrors(failed);
    setLoading(false);
  }, [setUnreadCount]);

  useEffect(() => { load(); }, [load, refreshKey]);

  useEffect(() => {
    if (!lastAlert?._liveId) return;
    setAlerts((current) => {
      if (!current) return current;
      const exists = current.alerts?.some((item) => String(item._id) === String(lastAlert._id));
      return exists ? current : { ...current, alerts: [lastAlert, ...(current.alerts || [])].slice(0, 5), unreadCount: (current.unreadCount || 0) + 1 };
    });
  }, [lastAlert]);

  const reading = vitals?.reading;
  const batch = prediction?.batch;
  const scoreProgress = typeof batch?.healthRiskScore === 'number' ? Math.min(100, Math.max(0, batch.healthRiskScore)) : 0;
  const trendPoints = trend?.points || [];
  const latestSystolic = trend?.statistics?.systolic;
  const systolicChange = typeof latestSystolic?.change === 'number' ? latestSystolic.change : null;
  const changeDirection = systolicChange === null ? null : systolicChange > 0 ? 'up' : systolicChange < 0 ? 'down' : 'steady';
  const previewAlerts = alerts?.alerts || [];

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="YOUR HEALTH, IN CONTEXT"
        title={`Good ${timeOfDay()}, ${greetingName(user?.name)}`}
        subtitle="A clear view of the health information you've chosen to track."
        action={<Button variant="secondary" onClick={() => setRefreshKey((key) => key + 1)} disabled={loading}><Activity size={16} /> Refresh</Button>}
      />

      {Object.keys(errors).length > 0 && <div className="dashboard-inline-error"><ErrorBlock message="Some overview sections could not be refreshed. Your other information is still available." onRetry={() => setRefreshKey((key) => key + 1)} /></div>}

      <section className="welcome-banner">
        <div className="welcome-copy">
          <div className="welcome-label"><Sparkles size={14} /> YOUR PERSONAL HEALTH SPACE</div>
          <h2>Small steps. A clearer picture.</h2>
          <p>Track readings over time, keep your records organized, and bring useful context to conversations with your care team.</p>
          <div className="welcome-actions"><Link to="/vitals" className="button button-light"><Plus size={16} /> Add a reading</Link><Link to="/predict" className="welcome-text-link">Review your insights <ArrowRight size={15} /></Link></div>
        </div>
        <div className="welcome-art" aria-hidden="true">
          <div className="welcome-orbit orbit-a" /><div className="welcome-orbit orbit-b" />
          <div className="welcome-heart"><HeartPulse size={38} strokeWidth={1.6} /></div>
          <div className="floating-stat floating-stat-top"><span>PERSONAL</span><strong><ShieldCheck size={14} /> Private</strong></div>
          <div className="floating-stat floating-stat-bottom"><span>RECENT CHECK-IN</span><strong><Clock3 size={14} /> {reading?.recordedAt ? formatDateTime(reading.recordedAt) : 'No reading yet'}</strong></div>
        </div>
      </section>

      <div className="section-heading-inline"><div><span className="eyebrow">AT A GLANCE</span><h2>Your latest readings</h2></div><Link className="text-link" to="/vitals">View vitals <ArrowRight size={15} /></Link></div>
      <div className="metric-grid">
        <MetricTile label="Blood pressure" value={reading?.systolic != null && reading?.diastolic != null ? `${reading.systolic}/${reading.diastolic}` : '—'} unit={reading ? 'mmHg' : ''} icon={Activity} tone="blue" footnote={reading ? 'Latest recorded values' : 'No reading recorded'} loading={loading && !vitals} />
        <MetricTile label="Blood glucose" value={formatMetric(reading?.glucose)} unit={reading?.glucose != null ? 'mg/dL' : ''} icon={Activity} tone="purple" footnote={reading ? 'Latest recorded value' : 'No reading recorded'} loading={loading && !vitals} />
        <MetricTile label="Heart rate" value={formatMetric(reading?.heartRate)} unit={reading?.heartRate != null ? 'bpm' : ''} icon={HeartPulse} tone="rose" footnote={reading ? 'Latest recorded value' : 'No reading recorded'} loading={loading && !vitals} />
        <MetricTile label="Oxygen saturation" value={formatMetric(reading?.spo2)} unit={reading?.spo2 != null ? '%' : ''} icon={Activity} tone="teal" footnote={reading ? 'Latest recorded value' : 'No reading recorded'} loading={loading && !vitals} />
      </div>

      <div className="dashboard-grid">
        <Panel className="dashboard-chart-panel">
          <PanelTitle title="Reading trends" description="Your recorded systolic readings over the last 14 days." action={<Badge tone="neutral">mmHg</Badge>} />
          {errors.trend ? <ErrorBlock message={errors.trend} onRetry={() => setRefreshKey((key) => key + 1)} /> : loading && !trend ? <LoadingBlock /> : trendPoints.length === 0 ? <EmptyBlock icon={Activity} title="No trend data yet" description="Add vitals over time to see your personal trend line." action={<Link to="/vitals" className="text-link">Add a reading <ArrowRight size={14} /></Link>} /> : (
            <>
              <div className="chart-summary-row"><div><strong>{latestSystolic?.latest != null ? `${formatMetric(latestSystolic.latest)} mmHg` : '—'}</strong><span>Latest systolic</span></div><div className={`trend-change trend-${changeDirection || 'steady'}`}>{changeDirection === 'up' ? <ArrowUpRight size={15} /> : changeDirection === 'down' ? <ArrowDownRight size={15} /> : <Activity size={14} />}{systolicChange === null ? '—' : `${systolicChange > 0 ? '+' : ''}${formatMetric(systolicChange)} mmHg`}<span>over range</span></div></div>
              <TrendChart data={trendPoints} metric="systolic" unit="mmHg" label="Systolic blood pressure" height={250} />
            </>
          )}
        </Panel>

        <Panel className="risk-summary-panel">
          <PanelTitle title="Model insights" description="Experimental estimates based on synthetic demonstration data; not clinically validated." action={<Badge tone="warning">Experimental</Badge>} />
          {errors.prediction ? <ErrorBlock message={errors.prediction} onRetry={() => setRefreshKey((key) => key + 1)} /> : loading && !prediction ? <LoadingBlock /> : !batch ? <EmptyBlock icon={BrainCircuit} title="No model estimate yet" description="A risk estimate is available after a real model run and a recorded vitals reading." action={<Link to="/predict" className="button button-secondary button-sm">View predictions <ArrowRight size={14} /></Link>} /> : (
            <div className="risk-score-content">
              <div className="risk-score-ring" data-risk={String(batch.healthRiskCategory || '').toLowerCase()} style={{ '--risk-progress': `${scoreProgress}%` }} role="img" aria-label={`Experimental overall model score: ${batch.healthRiskScore == null ? 'not available' : `${formatMetric(batch.healthRiskScore)} percent`}, ${batch.healthRiskCategory || 'unclassified'}`}><div><strong>{batch.healthRiskScore == null ? '—' : formatMetric(batch.healthRiskScore, '%')}</strong><span>overall score</span></div></div>
              <Badge tone={severityTone(batch.healthRiskCategory)}>{batch.healthRiskCategory || 'Unclassified'}</Badge>
              <p>Derived from the higher of the two disease-model probabilities in this batch.</p>
              <Link className="text-link" to="/predict">Review model results <ArrowRight size={14} /></Link>
              {batch.generatedAt && <span className="subtle-meta">Generated {formatDateTime(batch.generatedAt)}</span>}
            </div>
          )}
        </Panel>
      </div>

      <div className="dashboard-grid dashboard-grid-bottom">
        <Panel>
          <PanelTitle title="Recent alerts" description="Notifications generated from your account activity." action={<Link to="/alerts" className="text-link">View all <ArrowRight size={14} /></Link>} />
          {errors.alerts ? <ErrorBlock message={errors.alerts} onRetry={() => setRefreshKey((key) => key + 1)} /> : loading && !alerts ? <LoadingBlock /> : previewAlerts.length === 0 ? <EmptyBlock icon={Bell} title="You're all caught up" description="New alerts will appear here when the system records one for your account." /> : (
            <div className="alert-preview-list">{previewAlerts.slice(0, 4).map((alert) => <div className="alert-preview" key={alert._id || alert._liveId}><span className={`alert-dot alert-dot-${severityTone(alert.severity)}`} /><div><div className="alert-preview-title">{alert.message}</div><span>{formatDateTime(alert.createdAt)}</span></div><Badge tone={severityTone(alert.severity)}>{alert.severity}</Badge></div>)}</div>
          )}
        </Panel>
        <Panel className="quick-actions-panel">
          <PanelTitle title="Quick actions" description="Keep your health record current." />
          <div className="quick-action-list">
            <Link to="/vitals" className="quick-action"><span className="quick-action-icon action-teal"><Plus size={18} /></span><span><strong>Record a vital</strong><small>Add a reading to your timeline</small></span><ArrowRight size={16} /></Link>
            <Link to="/reports" className="quick-action"><span className="quick-action-icon action-blue"><Activity size={18} /></span><span><strong>Upload a report</strong><small>Keep a copy of a lab report</small></span><ArrowRight size={16} /></Link>
            <Link to="/reminders" className="quick-action"><span className="quick-action-icon action-purple"><Bell size={18} /></span><span><strong>Check reminders</strong><small>Review your medication schedule</small></span><ArrowRight size={16} /></Link>
          </div>
        </Panel>
      </div>

      <div className="clinical-note"><ShieldCheck size={16} /><span>VitalSense provides educational decision support. It does not diagnose, treat or replace advice from a qualified clinician.</span></div>
    </div>
  );
}
