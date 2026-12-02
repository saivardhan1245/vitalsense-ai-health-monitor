import React, { useEffect, useMemo, useState } from 'react';
import { Download, HeartPulse, QrCode, ShieldAlert, UserRound } from 'lucide-react';
import QRCode from 'qrcode';
import { Link } from 'react-router-dom';
import { api, getApiError } from '../api';
import { Badge, Button, EmptyBlock, ErrorBlock, LoadingBlock, Notice, PageHeading, Panel, PanelTitle } from '../components/ui';

const QR_FIELDS = [
  { key: 'name', label: 'Name' },
  { key: 'age', label: 'Age' },
  { key: 'bloodGroup', label: 'Blood group' },
  { key: 'phone', label: 'My phone number' },
  { key: 'allergies', label: 'Allergies' },
  { key: 'existingConditions', label: 'Existing conditions' },
  { key: 'currentMedications', label: 'Current medications' },
  { key: 'emergencyContact', label: 'Emergency contact' },
];
const DEFAULT_SELECTED = ['name', 'bloodGroup', 'allergies', 'emergencyContact'];

function profileLines(profile, selected) {
  const lines = ['VitalSense emergency information'];
  if (selected.includes('name') && profile.name) lines.push(`Name: ${profile.name}`);
  if (selected.includes('age') && profile.age != null) lines.push(`Age: ${profile.age}`);
  if (selected.includes('bloodGroup') && profile.bloodGroup) lines.push(`Blood group: ${profile.bloodGroup}`);
  if (selected.includes('phone') && profile.phone) lines.push(`Phone: ${profile.phone}`);
  if (selected.includes('allergies') && profile.allergies?.length) lines.push(`Allergies: ${profile.allergies.join(', ')}`);
  if (selected.includes('existingConditions') && profile.existingConditions?.length) lines.push(`Existing conditions: ${profile.existingConditions.join(', ')}`);
  if (selected.includes('currentMedications') && profile.currentMedications?.length) {
    lines.push(`Current medications: ${profile.currentMedications.map((item) => `${item.name}${item.dosage ? ` (${item.dosage})` : ''}`).join(', ')}`);
  }
  const contact = profile.emergencyContact || {};
  if (selected.includes('emergencyContact') && (contact.name || contact.phone)) {
    lines.push(`Emergency contact: ${[contact.name, contact.relation, contact.phone].filter(Boolean).join(' · ')}`);
  }
  return lines.length > 1 ? lines.join('\n') : '';
}

export default function EmergencyQRPage() {
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(DEFAULT_SELECTED);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [qrError, setQrError] = useState('');

  useEffect(() => {
    let active = true;
    api.profile.get()
      .then((response) => { if (active) setProfile(response.user || {}); })
      .catch((requestError) => { if (active) setError(getApiError(requestError, 'Your profile could not be loaded.')); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const encodedText = useMemo(() => profile ? profileLines(profile, selected) : '', [profile, selected]);

  useEffect(() => {
    let active = true;
    setQrDataUrl('');
    setQrError('');
    if (!encodedText) return () => { active = false; };
    QRCode.toDataURL(encodedText, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 320,
      color: { dark: '#0b1720', light: '#ffffff' },
    })
      .then((url) => { if (active) setQrDataUrl(url); })
      .catch(() => { if (active) setQrError('The QR code could not be generated on this device.'); });
    return () => { active = false; };
  }, [encodedText]);

  function toggleField(field) {
    setSelected((current) => current.includes(field) ? current.filter((item) => item !== field) : [...current, field]);
  }

  function downloadQr() {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = 'vitalsense-emergency-qr.png';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="ON-DEVICE PROFILE TOOL" title="Emergency QR" subtitle="Create a scannable card from information in your own profile. Choose exactly what to include." />
      {error && <Notice tone="error" title="Profile could not be loaded">{error}</Notice>}
      <Notice tone="warning" title="Know what you are sharing">Anyone who scans or photographs this QR code can read its contents. It is generated in your browser and is not stored by the backend.</Notice>

      {loading ? <LoadingBlock /> : error ? <ErrorBlock message="Emergency details are unavailable until your profile loads." /> : (
        <div className="emergency-layout">
          <Panel className="qr-controls-panel">
            <PanelTitle title="Select profile fields" description="Only populated fields you select are included in the QR content." action={<Badge tone="neutral">Private by choice</Badge>} />
            <div className="qr-field-list">{QR_FIELDS.map((field) => <label className="qr-field-option" key={field.key}><input type="checkbox" checked={selected.includes(field.key)} onChange={() => toggleField(field.key)} /><span>{field.label}</span></label>)}</div>
            <div className="qr-data-preview"><strong>Included information</strong><pre>{encodedText || 'Choose one or more populated fields to prepare a QR code.'}</pre></div>
            <Link to="/profile" className="text-link">Review or update your profile <UserRound size={15} /></Link>
          </Panel>

          <Panel className="emergency-qr-panel">
            <div className="qr-preview-header"><div className="qr-preview-symbol"><QrCode size={20} /></div><div><span className="eyebrow">VITALSENSE · EMERGENCY CARD</span><h2>Scan for selected information</h2></div></div>
            <div className="qr-canvas">
              {qrDataUrl ? <img src={qrDataUrl} alt="Emergency information QR code generated from selected profile fields" /> : loading ? <LoadingBlock label="Preparing QR code…" compact /> : qrError ? <ErrorBlock message={qrError} /> : <EmptyBlock icon={QrCode} title="No profile details selected" description="Select at least one populated field to generate a local QR code." />}
            </div>
            <div className="qr-download-row"><Button onClick={downloadQr} disabled={!qrDataUrl}><Download size={16} /> Download QR</Button><span><ShieldAlert size={14} /> Keep your downloaded copy secure.</span></div>
            <div className="qr-privacy-note"><HeartPulse size={15} /><span>This is a convenience card, not an official medical record or emergency dispatch service. Keep critical details updated in your profile.</span></div>
          </Panel>
        </div>
      )}
    </div>
  );
}
