import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Eye, FileText, FolderOpen, Plus, Trash2, UploadCloud } from 'lucide-react';
import { api, getApiError } from '../api';
import { Badge, Button, EmptyBlock, ErrorBlock, formatDateTime, LoadingBlock, Modal, Notice, PageHeading, Panel, PanelTitle, severityTone } from '../components/ui';

const STATUS_LABELS = {
  processed: 'Text processed',
  no_text: 'No readable text',
  metadata_only: 'Metadata only',
  failed: 'Extraction failed',
};

function processingTone(status) {
  if (status === 'processed') return 'success';
  if (status === 'failed') return 'danger';
  if (status === 'no_text' || status === 'metadata_only') return 'warning';
  return 'neutral';
}

export default function ReportsPage() {
  const fileInput = useRef(null);
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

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

  async function deleteReport(report) {
    if (!window.confirm(`Delete “${report.fileName}” from your report library?`)) return;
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
    </div>
  );
}
