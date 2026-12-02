import React, { useCallback, useEffect, useState } from 'react';
import { Activity, ArrowRight, BrainCircuit, CircleGauge, RefreshCw, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, getApiError } from '../api';
import { Badge, Button, EmptyBlock, ErrorBlock, formatDateTime, formatMetric, LoadingBlock, Notice, PageHeading, Panel, PanelTitle, severityTone } from '../components/ui';

const DISEASE_LABELS = {
  diabetes: 'Diabetes',
  heart_disease: 'Heart disease',
};

function ModelCard({ prediction }) {
  const label = DISEASE_LABELS[prediction.diseaseKey] || prediction.disease || 'Model result';
  const factors = prediction.contributingFactors || [];
  const importance = prediction.featureImportance || [];
  return (
    <Panel className="model-result-card">
      <div className="model-result-heading"><div className="model-card-icon"><BrainCircuit size={18} /></div><div><span className="eyebrow">EXPERIMENTAL MODEL ESTIMATE</span><h3>{label}</h3></div><Badge tone={severityTone(prediction.riskLevel)}>{prediction.riskLevel}</Badge></div>
      <div className="probability-row"><strong>{formatMetric(prediction.probability, '%')}</strong><span>estimated probability</span></div>
      <div className="probability-track" role="img" aria-label={`${label} estimated probability ${prediction.probability}%`}><span style={{ width: `${Math.max(0, Math.min(100, Number(prediction.probability) || 0))}%` }} /></div>
      <div className="model-used">Model: {prediction.modelUsed || '—'}</div>
      {factors.length > 0 && <div className="factor-section"><h4>Contributing factors</h4><ul className="factor-list">{factors.slice(0, 4).map((factor, index) => <li key={`${factor.field || factor.factor}-${index}`}><span className={`factor-dot factor-${severityTone(factor.severity)}`} /><div><strong>{factor.factor || factor.label || factor.field}</strong><span>{factor.detail || [factor.value, factor.severity].filter(Boolean).join(' · ')}</span></div></li>)}</ul></div>}
      {importance.length > 0 && <details className="importance-details"><summary>Model feature importance</summary><div className="importance-list">{importance.slice(0, 5).map((item, index) => <div className="importance-row" key={`${item.feature}-${index}`}><span>{item.label || item.feature}</span><div><i style={{ width: `${Math.max(0, Math.min(100, (Number(item.importance) || 0) * 100))}%` }} /></div></div>)}</div></details>}
    </Panel>
  );
}

export default function PredictPage() {
  const [latest, setLatest] = useState(null);
  const [readings, setReadings] = useState([]);
  const [history, setHistory] = useState([]);
  const [selectedVitalsId, setSelectedVitalsId] = useState('');
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [success, setSuccess] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    setHistoryError('');
    const [latestResult, readingsResult, historyResult] = await Promise.allSettled([
      api.predictions.latest(),
      api.vitals.list({ limit: 20 }),
      api.predictions.list({ limit: 20 }),
    ]);
    if (latestResult.status === 'fulfilled') setLatest(latestResult.value);
    else setError(getApiError(latestResult.reason, 'The latest estimate could not be loaded.'));
    if (readingsResult.status === 'fulfilled') {
      const items = readingsResult.value.readings || [];
      setReadings(items);
      if (items.length && !selectedVitalsId) setSelectedVitalsId(String(items[items.length - 1]._id));
    } else setError((current) => current || getApiError(readingsResult.reason, 'Your vitals could not be loaded.'));
    if (historyResult.status === 'fulfilled') setHistory(historyResult.value.predictions || []);
    else setHistoryError(getApiError(historyResult.reason, 'Prediction history could not be loaded.'));
    setLoading(false);
  }, [selectedVitalsId]);

  useEffect(() => { load(); }, [load]);

  async function runPrediction() {
    setError('');
    setSuccess('');
    setRunning(true);
    try {
      const result = await api.predictions.run(selectedVitalsId ? { vitalsId: selectedVitalsId } : {});
      setLatest({ hasData: true, batch: result });
      setSuccess('A new model result batch was saved to your account.');
      setHistory((current) => [...(result.predictions || []), ...current]);
    } catch (requestError) {
      setError(getApiError(requestError, 'A model estimate could not be generated. No result was saved.'));
    } finally {
      setRunning(false);
    }
  }

  const batch = latest?.batch;
  const predictions = batch?.predictions || [];
  const score = batch?.healthRiskScore;
  const category = batch?.healthRiskCategory;

  return (
    <div className="page-stack">
      <PageHeading eyebrow="MODEL-BASED DECISION SUPPORT" title="Risk insights" subtitle="Review estimates returned by the connected prediction models. Nothing is calculated or filled in when the service is unavailable." action={<Button onClick={runPrediction} disabled={running || loading || readings.length === 0}><Sparkles size={16} />{running ? 'Running models…' : 'Run prediction'}</Button>} />

      <Notice tone="warning" title="Experimental model estimates — not clinical diagnoses">
        These models were trained on synthetic demonstration data and have not been clinically validated. Outputs are for education only, not diagnosis or treatment; discuss health decisions with a qualified clinician.
      </Notice>

      {error && <Notice tone="error" title="Prediction request not completed">{error}</Notice>}
      {success && <Notice tone="success" title="Prediction saved">{success}</Notice>}

      <Panel className="prediction-run-panel">
        <div className="prediction-run-copy"><div className="run-icon"><CircleGauge size={22} /></div><div><strong>Choose a recorded vitals entry</strong><p>The API uses your selected reading and profile information. If no reading is available, record one first.</p></div></div>
        <div className="prediction-run-controls">
          <label className="select-control" htmlFor="prediction-vitals"><span>Vitals input</span><select id="prediction-vitals" value={selectedVitalsId} onChange={(event) => setSelectedVitalsId(event.target.value)} disabled={readings.length === 0}><option value="">Latest available reading</option>{readings.map((reading) => <option key={reading._id} value={reading._id}>{formatDateTime(reading.recordedAt)}{reading.systolic != null ? ` · ${reading.systolic}/${reading.diastolic ?? '—'} mmHg` : ''}</option>)}</select></label>
          <Button variant="secondary" onClick={load} disabled={loading || running}><RefreshCw size={15} /> Refresh</Button>
        </div>
      </Panel>

      {loading && !latest ? <LoadingBlock /> : !batch ? <Panel><EmptyBlock icon={BrainCircuit} title="No saved model result" description={readings.length ? 'Run both connected models to create a result batch for your latest recorded data.' : 'Record a vitals reading before requesting a model estimate.'} action={<Link to="/vitals" className="button button-secondary button-sm">Go to vitals <ArrowRight size={14} /></Link>} /></Panel> : (
        <>
          <Panel className="score-overview-panel">
            <div className="score-overview-main"><div className="score-overview-icon"><CircleGauge size={21} /></div><div><span className="eyebrow">EXPERIMENTAL OVERALL MODEL SCORE</span><div className="score-overview-value">{score == null ? '—' : formatMetric(score, '%')}</div><p>Derived from the higher of the two disease-specific model probabilities.</p></div></div>
            <div className="score-overview-side"><Badge tone={severityTone(category)}>{category || 'Not classified'}</Badge><span>Generated {formatDateTime(batch.generatedAt)}</span><span>Batch {batch.batchId ? `${String(batch.batchId).slice(0, 8)}…` : '—'}</span></div>
          </Panel>
          <div className="model-grid">{predictions.length ? predictions.map((prediction) => <ModelCard key={prediction.diseaseKey} prediction={prediction} />) : <ErrorBlock message="The saved batch did not contain model details." />}</div>
        </>
      )}

      {historyError && <ErrorBlock message={historyError} onRetry={load} />}
      <Panel>
        <PanelTitle title="Recent model outputs" description="Saved records from prediction batches returned by the ML service." action={<Badge tone="neutral">{history.length} results</Badge>} />
        {loading && history.length === 0 ? <LoadingBlock /> : history.length === 0 ? <EmptyBlock icon={Activity} title="No prediction history" description="Saved model outputs will appear here after a successful run." /> : (
          <div className="table-scroll"><table className="data-table"><thead><tr><th>Disease model</th><th>Probability</th><th>Model</th><th>Saved</th></tr></thead><tbody>{history.slice(0, 20).map((item, index) => <tr key={item._id || `${item.batchId}-${item.diseaseKey}-${index}`}><td><strong>{DISEASE_LABELS[item.diseaseKey] || item.diseaseKey}</strong><span className="table-subline">{item.batchId ? `${item.batchId.slice(0, 8)}…` : ''}</span></td><td>{formatMetric(item.probability, '%')}</td><td>{item.modelUsed || '—'}</td><td>{formatDateTime(item.createdAt)}</td></tr>)}</tbody></table></div>
        )}
      </Panel>

      <Notice tone="info" title="Experimental model disclaimer">{batch?.disclaimer || 'Experimental model-generated risk estimates based on synthetic demonstration data. These models are not clinically validated. Outputs are for education only, are not a medical diagnosis and do not replace advice from a qualified clinician.'}</Notice>
    </div>
  );
}
