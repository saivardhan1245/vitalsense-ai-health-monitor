import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Eye, FileText, FolderOpen, Plus, Trash2, UploadCloud } from 'lucide-react';
import { api, getApiError } from '../api';
import { Badge, Button, EmptyBlock, ErrorBlock, formatDateTime, LoadingBlock, Modal, Notice, PageHeading, Panel, PanelTitle, severityTone } from '../components/ui';

const STATUS_LABELS = {
  uploaded: 'Uploaded',
  processing: 'Processing',
  review_required: 'Review Required',
  verified: 'Verified',
  processed: 'Text processed',
  no_text: 'No readable text',
  metadata_only: 'Metadata only',
  failed: 'Extraction failed',
};

function processingTone(status) {
  if (status === 'verified' || status === 'processed') return 'success';
  if (status === 'failed') return 'danger';
  if (status === 'review_required' || status === 'no_text' || status === 'metadata_only') return 'warning';
  return 'neutral';
}

export default function ReportsPage() {
  const fileInput = useRef(null);
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [confirmDeleteReport, setConfirmDeleteReport] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [activeTab, setActiveTab] = useState('all');
  const [trends, setTrends] = useState([]);
  const [trendsLoading, setTrendsLoading] = useState(false);
  const [reviewReport, setReviewReport] = useState(null);
  const [reviewRows, setReviewRows] = useState([]);
  const [savingReview, setSavingReview] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [pastedText, setPastedText] = useState('');
  const [processingText, setProcessingText] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await api.reports.list({ limit: 50 });
      setReports(response.reports || []);
    } catch (requestError) {
      setError(getApiError(requestError, 'Your report list could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function handleFile(file) {
    if (!file) return;
    const validExtension = /\.(pdf|png|jpe?g)$/i.test(file.name);
    if (!validExtension) {
      setError('Choose a PDF, PNG or JPG file. The server also verifies its contents.');
      return;
    }
    setError('');
    setSuccess('');
    setUploading(true);
    try {
      const response = await api.reports.upload(file);
      setReports((current) => [response.report, ...current]);
      setSuccess(`“${response.report.fileName}” was uploaded. Processing status: ${STATUS_LABELS[response.report.processingStatus] || response.report.processingStatus}.`);
    } catch (requestError) {
      setError(getApiError(requestError, 'The report could not be uploaded.'));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function openReport(report) {
    setSelected(report);
    setDetail(null);
    setDetailLoading(true);
    try {
      const response = await api.reports.get(report._id);
      setDetail(response.report);
    } catch (requestError) {
      setError(getApiError(requestError, 'Report details could not be loaded.'));
    } finally {
      setDetailLoading(false);
    }
  }

  async function downloadReport(report) {
    setBusyId(report._id);
    setError('');
    try {
      const response = await api.reports.download(report._id);
      const url = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = report.fileName || 'health-report';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (requestError) {
      setError(getApiError(requestError, 'The original file could not be downloaded.'));
    } finally {
      setBusyId('');
    }
  }

  useEffect(() => {
    if (!confirmDeleteReport) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !busyId) setConfirmDeleteReport(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDeleteReport, busyId]);

  function deleteReport(report) {
    setConfirmDeleteReport(report);
  }

  async function handleProcessText() {
    if (!pastedText.trim() || processingText) return;
    setProcessingText(true);
    setError('');
    setSuccess('');
    try {
      const response = await api.reports.uploadText(pastedText);
      const created = response.report;
      if (created) {
        setReports((current) => [created, ...current]);
        setSelected(created);
        setDetail(created);
      }
      setPastedText('');
      setSuccess('Report text processed and saved.');
    } catch (requestError) {
      setError(getApiError(requestError, 'Could not process pasted report text.'));
    } finally {
      setProcessingText(false);
    }
  }

  async function confirmRemoveReport() {
    const report = confirmDeleteReport;
    if (!report) return;
    setBusyId(report._id);
    setError('');
    try {
      await api.reports.remove(report._id);
      setReports((current) => current.filter((item) => item._id !== report._id));
      if (String(selected?._id) === String(report._id)) {
        setSelected(null);
        setDetail(null);
      }
      setSuccess('Report deleted from your account.');
      setConfirmDeleteReport(null);
    } catch (requestError) {
      setError(getApiError(requestError, 'The report could not be deleted.'));
    } finally {
      setBusyId('');
    }
  }

  const activeReport = detail || selected;

  return (
    <div className="page-stack">
      <PageHeading eyebrow="YOUR DOCUMENT LIBRARY" title="Health reports" subtitle="Keep your uploaded documents and explicitly extracted values together." action={<Button onClick={() => fileInput.current?.click()} disabled={uploading}><UploadCloud size={16} />{uploading ? 'Uploading…' : 'Upload report'}</Button>} />

      <Panel style={{ marginBottom: 16 }}>
        <PanelTitle title="Paste Report Text" subtitle="Paste laboratory report text directly without uploading a PDF or image." />
        <textarea
          rows={5}
          value={pastedText}
          onChange={(e) => setPastedText(e.target.value)}
          placeholder="Paste laboratory report text here (e.g. Hemoglobin 13.5 g/dL 13.0-17.0)..."
          style={{ width: '100%', padding: '10px 12px', marginTop: 8, marginBottom: 10, resize: 'vertical' }}
          disabled={processingText}
        />
        <Button onClick={handleProcessText} disabled={processingText || !pastedText.trim()}>
          {processingText ? 'Processing…' : 'Process Text'}
        </Button>
      </Panel>
      <input ref={fileInput} type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" className="visually-hidden" aria-label="Choose report file" onChange={(event) => handleFile(event.target.files?.[0])} />
      {error && <Notice tone="error" title="Report request failed">{error}</Notice>}
      {success && <Notice tone="success" title="Updated">{success}</Notice>}

      <Panel className="report-upload-panel">
        <div className="report-upload-icon"><FolderOpen size={22} /></div>
        <div className="report-upload-copy"><strong>Upload a lab report or health document</strong><p>PDF text can be parsed for values and ranges printed in the report. Images are stored securely, but OCR is not enabled.</p><span>PDF · PNG · JPG. File size is subject to the server's upload limit.</span></div>
        <Button variant="secondary" onClick={() => fileInput.current?.click()} disabled={uploading}><Plus size={16} /> Select file</Button>
      </Panel>

      <Panel>
        <PanelTitle title="Your reports" description="Only documents associated with your signed-in account are shown." action={<Badge tone="neutral">{reports.length} reports</Badge>} />
        {loading ? <LoadingBlock /> : error && reports.length === 0 ? <ErrorBlock message={error} onRetry={load} /> : reports.length === 0 ? <EmptyBlock icon={FileText} title="No reports uploaded yet" description="Your reports will appear here after you choose and upload a file." action={<Button variant="secondary" size="sm" onClick={() => fileInput.current?.click()}><UploadCloud size={15} /> Choose a report</Button>} /> : (
          <div className="report-list">{reports.map((report) => {
            const abnormal = (report.extractedParameters || []).filter((parameter) => ['high', 'low'].includes(parameter.status)).length;
            return <article className="report-row" key={report._id}>
              <div className="report-file-icon"><FileText size={19} /></div>
              <div className="report-main"><div className="report-title-row"><h3>{report.fileName}</h3><Badge tone={processingTone(report.processingStatus)}>{STATUS_LABELS[report.processingStatus] || report.processingStatus || 'Not processed'}</Badge></div><div className="report-meta"><span>{String(report.fileType || '').toUpperCase()}</span><span>{formatDateTime(report.createdAt)}</span>{report.fileSize != null && <span>{Math.max(1, Math.round(report.fileSize / 1024))} KB</span>}</div><p>{report.summary || 'No summary is available for this report.'}</p></div>
              <div className="report-facts">{report.extractedParameters?.length > 0 && <span>{report.extractedParameters.length} extracted value{report.extractedParameters.length === 1 ? '' : 's'}</span>}{abnormal > 0 && <Badge tone="warning">{abnormal} flagged</Badge>}</div>
              <div className="report-actions"><Button size="sm" variant="quiet" onClick={() => openReport(report)} aria-label={`View ${report.fileName}`}><Eye size={16} /> Details</Button><Button size="sm" variant="quiet" onClick={() => downloadReport(report)} disabled={busyId === report._id} aria-label={`Download ${report.fileName}`}><Download size={16} /></Button><Button size="sm" variant="quiet-danger" onClick={() => deleteReport(report)} disabled={busyId === report._id} aria-label={`Delete ${report.fileName}`}><Trash2 size={16} /></Button></div>
            </article>;
          })}</div>
        )}
      </Panel>

      <Notice tone="info" title="Extraction is document-bound">Values are only shown when the report contains readable, explicit measurements or flags. Missing values are not assumed normal, and scanned PDFs may not yield text.</Notice>

      {selected && <Modal title={activeReport?.fileName || 'Report details'} description={`${String(activeReport?.fileType || '').toUpperCase()} · Uploaded ${formatDateTime(activeReport?.createdAt)}`} onClose={() => { setSelected(null); setDetail(null); }} wide>
        {detailLoading ? <LoadingBlock label="Loading report details…" /> : !detail ? <ErrorBlock message="Report details are not available." /> : <div className="report-detail-content">
          <div className="report-detail-summary"><Badge tone={processingTone(detail.processingStatus)}>{STATUS_LABELS[detail.processingStatus] || detail.processingStatus}</Badge><p>{detail.summary || 'No summary is available.'}</p></div>
          {detail.extractedParameters?.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Parameter</th><th>Value</th><th>Printed range</th><th>Classification</th></tr></thead><tbody>{detail.extractedParameters.map((parameter, index) => <tr key={`${parameter.parameter}-${index}`}><td><strong>{parameter.parameter}</strong></td><td>{[parameter.value, parameter.unit].filter(Boolean).join(' ') || '—'}</td><td>{parameter.referenceRange || 'Not printed'}</td><td><Badge tone={severityTone(parameter.status)}>{parameter.status}</Badge></td></tr>)}</tbody></table></div> : <EmptyBlock icon={FileText} title="No measurements extracted" description="No values were inferred from this report." />}
          <div className="report-detail-actions"><Button variant="secondary" onClick={() => downloadReport(detail)} disabled={busyId === detail._id}><Download size={16} /> Download original</Button><Button variant="quiet-danger" onClick={() => deleteReport(detail)} disabled={busyId === detail._id}><Trash2 size={16} /> Delete report</Button></div>
        </div>}
      </Modal>}
      {confirmDeleteReport && (
        <div
          className="confirm-modal-backdrop"
          role="presentation"
          onClick={() => { if (!busyId) setConfirmDeleteReport(null); }}
        >
          <div
            className="confirm-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-report-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="confirm-modal-icon">
              <Trash2 size={20} />
            </div>
            <h3 id="delete-report-title">Delete report?</h3>
            <p>
              Are you sure you want to delete <strong>{confirmDeleteReport.fileName}</strong>? This action cannot be undone.
            </p>
            <div className="confirm-modal-actions">
              <Button
                variant="secondary"
                onClick={() => setConfirmDeleteReport(null)}
                disabled={busyId === confirmDeleteReport._id}
              >
                Cancel
              </Button>
              <button
                type="button"
                className="confirm-delete-btn"
                onClick={confirmRemoveReport}
                disabled={busyId === confirmDeleteReport._id}
              >
                {busyId === confirmDeleteReport._id ? 'Deleting…' : 'Delete Report'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
