import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Download, FileText, HeartPulse, Plus, Save, SlidersHorizontal } from 'lucide-react';
import { api, getApiError, getFieldErrors } from '../api';
import TrendChart from '../components/TrendChart';
import BaselinePanel from '../components/BaselinePanel';
import { Badge, Button, EmptyBlock, ErrorBlock, Field, formatDateTime, formatMetric, LoadingBlock, Notice, PageHeading, Panel, PanelTitle, severityTone } from '../components/ui';

const VITAL_FIELDS = [
  { key: 'systolic', label: 'Systolic pressure', unit: 'mmHg', min: 50, max: 260 },
  { key: 'diastolic', label: 'Diastolic pressure', unit: 'mmHg', min: 30, max: 180 },
  { key: 'glucose', label: 'Blood glucose', unit: 'mg/dL', min: 20, max: 700 },
  { key: 'heartRate', label: 'Heart rate', unit: 'bpm', min: 25, max: 250 },
  { key: 'spo2', label: 'Oxygen saturation', unit: '%', min: 50, max: 100 },
  { key: 'temperature', label: 'Temperature', unit: '°F', min: 90, max: 110 },
  { key: 'height', label: 'Height', unit: 'cm', min: 50, max: 250 },
  { key: 'weight', label: 'Weight', unit: 'kg', min: 10, max: 300 },
];

const SYMPTOMS = [
  ['increased_thirst', 'Increased thirst'], ['frequent_urination', 'Frequent urination'], ['fatigue', 'Fatigue'],
  ['blurred_vision', 'Blurred vision'], ['chest_pain', 'Chest pain'], ['breathlessness', 'Breathlessness'],
  ['dizziness', 'Dizziness'], ['headache', 'Headache'], ['palpitations', 'Palpitations'],
  ['swelling_feet', 'Swelling in feet'], ['numbness_tingling', 'Numbness or tingling'],
  ['slow_healing', 'Slow-healing wounds'], ['unexplained_weight_loss', 'Unexplained weight loss'], ['nausea', 'Nausea'],
];

const TREND_METRICS = [
  { key: 'systolic', label: 'Systolic pressure', unit: 'mmHg' },
  { key: 'diastolic', label: 'Diastolic pressure', unit: 'mmHg' },
  { key: 'glucose', label: 'Blood glucose', unit: 'mg/dL' },
  { key: 'heartRate', label: 'Heart rate', unit: 'bpm' },
  { key: 'spo2', label: 'Oxygen saturation', unit: '%' },
  { key: 'temperature', label: 'Temperature', unit: '°F' },
  { key: 'weight', label: 'Weight', unit: 'kg' },
  { key: 'bmi', label: 'Body mass index', unit: '' },
];

const EMPTY_FORM = Object.fromEntries(VITAL_FIELDS.map(({ key }) => [key, '']));

function formatReadingValue(reading, field) {
  if (!reading || reading[field.key] == null) return '—';
  return `${formatMetric(reading[field.key])}${field.unit ? ` ${field.unit}` : ''}`;
}

export default function VitalsPage() {
  const [readings, setReadings] = useState([]);
  const [trend, setTrend] = useState(null);
  const [baseline, setBaseline] = useState(null);
  const [baselineLoading, setBaselineLoading] = useState(true);
  const [baselineError, setBaselineError] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [metric, setMetric] = useState('systolic');
  const [days, setDays] = useState(30);
  const [form, setForm] = useState(EMPTY_FORM);
  const [selectedSymptoms, setSelectedSymptoms] = useState([]);
  const [recordedAt, setRecordedAt] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [summarising, setSummarising] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [readingResponse, trendResponse] = await Promise.all([
        api.vitals.list({ limit: 100 }),
        api.vitals.trends({ days, metric }),
      ]);
      setReadings(readingResponse.readings || []);
      setTrend(trendResponse);
    } catch (requestError) {
      setError(getApiError(requestError, 'Vitals could not be loaded.'));
    } finally {
      setLoading(false);
    }

    // The personal baseline is loaded independently: if it fails, the rest of
    // the page still works and the panel reports its own error.
    setBaselineLoading(true);
    setBaselineError('');
    try {
      const baselineResponse = await api.vitals.baseline({ days: 365 });
      setBaseline(baselineResponse);
    } catch (requestError) {
      setBaselineError(getApiError(requestError, 'Your personal baseline could not be loaded.'));
    } finally {
      setBaselineLoading(false);
    }
  }, [days, metric]);

  useEffect(() => { load(); }, [load, refreshKey]);

  function updateField(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
    setFieldErrors((current) => ({ ...current, [key]: undefined }));
    setSuccess('');
  }

  function toggleSymptom(key) {
    setSelectedSymptoms((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
  }

  async function submitReading(event) {
    event.preventDefault();
    setFieldErrors({});
    setSuccess('');
    const body = {};
    VITAL_FIELDS.forEach(({ key }) => {
      if (form[key] !== '') body[key] = Number(form[key]);
    });
    if (selectedSymptoms.length) body.symptoms = selectedSymptoms;
    if (recordedAt) body.recordedAt = new Date(recordedAt).toISOString();
    if (!Object.keys(body).some((key) => VITAL_FIELDS.some((field) => field.key === key))) {
      setFieldErrors({ measurements: 'Enter at least one measurement before saving.' });
      return;
    }

    setSubmitting(true);
    try {
      const response = await api.vitals.create(body);
      const findingCount = response.abnormalities?.length || 0;
      const baselineDeviations = response.baselineProcessing?.unusualMetrics?.length || 0;
      const notes = [];
      if (findingCount) notes.push(`${findingCount} reference-range finding${findingCount === 1 ? '' : 's'}`);
      if (baselineDeviations) notes.push(`${baselineDeviations} difference${baselineDeviations === 1 ? '' : 's'} from your personal baseline`);
      setSuccess(`Reading saved${notes.length ? ` with ${notes.join(' and ')}` : ''}.`);
      setForm(EMPTY_FORM);
      setSelectedSymptoms([]);
      setRecordedAt('');
      setRefreshKey((key) => key + 1);
    } catch (requestError) {
      setError(getApiError(requestError, 'The reading could not be saved.'));
      setFieldErrors(getFieldErrors(requestError));
    } finally {
      setSubmitting(false);
    }
  }

  async function exportCsv() {
    setExporting(true);
    setError('');
    try {
      const response = await api.vitals.exportCsv();
      const url = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `vitalsense-vitals-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (requestError) {
      setError(getApiError(requestError, 'The CSV export could not be downloaded.'));
    } finally {
      setExporting(false);
    }
  }

  async function downloadVisitSummary() {
    setSummarising(true);
    setError('');
    try {
      const response = await api.summary.visitPdf({ days: 30 });
      const url = URL.createObjectURL(new Blob([response.data], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `vitalsense-visit-summary-${new Date().toISOString().slice(0, 10)}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (requestError) {
      setError(getApiError(requestError, 'The visit summary could not be generated.'));
    } finally {
      setSummarising(false);
    }
  }

  const selectedTrend = TREND_METRICS.find((item) => item.key === metric) || TREND_METRICS[0];
  const stats = trend?.statistics?.[metric];
  const signals = (trend?.trendSignals || []).filter((item) => item.field === metric);

  return (
    <div className="page-stack">
      <PageHeading eyebrow="YOUR MEASUREMENTS" title="Vitals" subtitle="Record readings and explore how your measurements change over time." action={
        <div className="heading-actions">
          <Button variant="secondary" onClick={downloadVisitSummary} disabled={summarising || readings.length === 0}>
            <FileText size={16} />{summarising ? 'Building PDF…' : 'Visit summary PDF'}
          </Button>
          <Button variant="secondary" onClick={exportCsv} disabled={exporting || readings.length === 0}>
            <Download size={16} />{exporting ? 'Preparing…' : 'Export CSV'}
          </Button>
        </div>
      } />

      {error && <Notice tone="error" title="Vitals request failed">{error}</Notice>}
      <p className="subtle-meta heading-note">
        The visit summary PDF is assembled from the records you have entered and can be shared at an appointment.
        It contains no laboratory results and no uploaded documents, and the model estimates it shows are
        experimental and not clinically validated.
      </p>
      {success && <Notice tone="success" title="Saved">{success}</Notice>}

      <div className="vitals-layout">
        <Panel className="vitals-entry-panel">
          <PanelTitle title="Add a reading" description="Only enter measurements you have. Unfilled values stay unreported." action={<span className="panel-icon-soft"><Plus size={17} /></span>} />
          <form className="stack-form" onSubmit={submitReading}>
            <div className="vitals-field-grid">
              {VITAL_FIELDS.map((field) => (
                <Field key={field.key} label={`${field.label} · ${field.unit}`} id={`vital-${field.key}`} error={fieldErrors[field.key]}>
                  <input id={`vital-${field.key}`} type="number" inputMode="decimal" min={field.min} max={field.max} step="any" placeholder="—" value={form[field.key]} onChange={(event) => updateField(field.key, event.target.value)} />
                </Field>
              ))}
            </div>
            <Field label="Recorded at (optional)" id="vital-recorded-at" hint="Leave blank to use the time this entry is saved.">
              <input id="vital-recorded-at" type="datetime-local" value={recordedAt} onChange={(event) => setRecordedAt(event.target.value)} />
            </Field>
            <fieldset className="symptom-fieldset">
              <legend>Symptoms (optional)</legend>
              <p>Select only symptoms you are currently experiencing.</p>
              <div className="chip-picker">{SYMPTOMS.map(([key, label]) => <button key={key} type="button" className={`choice-chip ${selectedSymptoms.includes(key) ? 'choice-chip-selected' : ''}`} aria-pressed={selectedSymptoms.includes(key)} onClick={() => toggleSymptom(key)}>{label}</button>)}</div>
            </fieldset>
            {fieldErrors.measurements && <div className="field-error" role="alert">{fieldErrors.measurements}</div>}
            <Button type="submit" disabled={submitting}><Save size={16} />{submitting ? 'Saving reading…' : 'Save reading'}</Button>
            <p className="form-disclaimer">These readings are stored in your patient record and are not a diagnosis.</p>
          </form>
        </Panel>

        <Panel className="vitals-trend-panel">
          <PanelTitle title="Personal trend" description="A timeline based on the readings you've recorded." action={<SlidersHorizontal size={18} className="panel-heading-icon" />} />
          <div className="trend-controls">
            <Field label="Measurement" id="trend-metric">
              <select id="trend-metric" value={metric} onChange={(event) => setMetric(event.target.value)}>{TREND_METRICS.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select>
            </Field>
            <Field label="Time range" id="trend-days">
              <select id="trend-days" value={days} onChange={(event) => setDays(Number(event.target.value))}><option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option><option value={365}>1 year</option></select>
            </Field>
          </div>
          {loading && !trend ? <LoadingBlock /> : error ? <ErrorBlock message="Trend information could not be loaded." onRetry={() => setRefreshKey((key) => key + 1)} /> : (trend?.points || []).filter((point) => typeof point[metric] === 'number').length < 2 ? <EmptyBlock icon={Activity} title="Not enough readings to chart" description="Add at least two readings with this measurement to see a trend." /> : (
            <>
              <div className="trend-stat-row"><div><strong>{stats?.latest == null ? '—' : `${formatMetric(stats.latest)}${selectedTrend.unit ? ` ${selectedTrend.unit}` : ''}`}</strong><span>Latest recorded</span></div><div><strong>{stats?.average == null ? '—' : `${formatMetric(stats.average)}${selectedTrend.unit ? ` ${selectedTrend.unit}` : ''}`}</strong><span>Average in range</span></div><div><strong>{stats?.dataPoints ?? 0}</strong><span>Data points</span></div></div>
              <TrendChart data={trend.points} metric={metric} unit={selectedTrend.unit} label={selectedTrend.label} height={260} />
              {signals.length > 0 && <div className="trend-signal-list">{signals.map((signal) => <Notice key={signal.field} tone={signal.worsening ? 'warning' : 'info'} title={`${signal.label} trend`}>{signal.classification} signal across {signal.dataPoints} dated readings. This is a descriptive trend, not a diagnosis.</Notice>)}</div>}
              <p className="subtle-meta trend-method-note">{trend?.trendMethod || 'Trend signals are descriptive and based on recorded dates and application reference ranges.'}</p>
            </>
          )}
        </Panel>
      </div>

      <BaselinePanel
        baseline={baseline}
        loading={baselineLoading}
        error={baselineError}
        onRetry={() => setRefreshKey((key) => key + 1)}
      />

      <Panel>
        <PanelTitle title="Reading history" description="Newest entries appear first. Values you did not record remain blank." action={<Badge tone="neutral">{readings.length} recorded</Badge>} />
        {loading && readings.length === 0 ? <LoadingBlock /> : error && readings.length === 0 ? <ErrorBlock message={error} onRetry={() => setRefreshKey((key) => key + 1)} /> : readings.length === 0 ? <EmptyBlock icon={HeartPulse} title="Your timeline starts here" description="Once you save a reading, it will appear here with the values you entered." /> : (
          <div className="table-scroll"><table className="data-table"><thead><tr><th>Recorded</th>{VITAL_FIELDS.map((field) => <th key={field.key}>{field.label}</th>)}<th>Reference flags</th></tr></thead><tbody>{[...readings].reverse().map((reading) => <tr key={reading._id}><td><strong>{formatDateTime(reading.recordedAt)}</strong></td>{VITAL_FIELDS.map((field) => <td key={field.key}>{formatReadingValue(reading, field)}</td>)}<td>{reading.abnormalities?.length ? <div className="table-badges">{reading.abnormalities.slice(0, 2).map((finding) => <Badge key={finding.field} tone={severityTone(finding.severity)}>{finding.label}</Badge>)}</div> : <Badge tone="neutral">No flags</Badge>}</td></tr>)}</tbody></table></div>
        )}
      </Panel>
    </div>
  );
}
