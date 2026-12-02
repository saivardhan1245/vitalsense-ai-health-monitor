import React, { useCallback, useEffect, useState } from 'react';
import { ArrowUpRight, HeartPulse, Plus, Save, ShieldCheck, Trash2, UserRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, getApiError, getFieldErrors } from '../api';
import { Badge, Button, ErrorBlock, Field, formatMetric, LoadingBlock, Notice, PageHeading, Panel, PanelTitle } from '../components/ui';
import { useAuth } from '../auth/AuthContext';

const GENDERS = ['Male', 'Female', 'Other'];
const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const RELATIONSHIPS = ['Spouse', 'Parent', 'Child', 'Sibling', 'Relative', 'Friend', 'Caregiver', 'Other'];

function listText(values) {
  return Array.isArray(values) ? values.join('\n') : '';
}

function splitList(value) {
  return String(value || '').split(/[\n,]/).map((item) => item.trim()).filter(Boolean);
}

function formFromProfile(user) {
  const contact = user?.emergencyContact || {};
  return {
    name: user?.name || '',
    age: user?.age == null ? '' : String(user.age),
    gender: user?.gender || '',
    bloodGroup: user?.bloodGroup || '',
    phone: user?.phone || '',
    allergies: listText(user?.allergies),
    existingConditions: listText(user?.existingConditions),
    medicalHistory: user?.medicalHistory || '',
    emergencyName: contact.name || '',
    emergencyPhone: contact.phone || '',
    emergencyRelation: contact.relation || '',
    currentMedications: Array.isArray(user?.currentMedications) ? user.currentMedications.map((item) => ({ name: item.name || '', dosage: item.dosage || '' })) : [],
  };
}

export default function ProfilePage() {
  const { setUser: setAuthUser } = useAuth();
  const [profile, setProfile] = useState(null);
  const [form, setForm] = useState(formFromProfile(null));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await api.profile.get();
      setProfile(response.user);
      setForm(formFromProfile(response.user));
      setAuthUser(response.user);
    } catch (requestError) {
      setError(getApiError(requestError, 'Your profile could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, [setAuthUser]);

  useEffect(() => { load(); }, [load]);

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => ({ ...current, [field]: undefined }));
    setSuccess('');
  }

  function updateMedication(index, key, value) {
    setForm((current) => ({
      ...current,
      currentMedications: current.currentMedications.map((item, itemIndex) => itemIndex === index ? { ...item, [key]: value } : item),
    }));
  }

  function addMedication() {
    if (form.currentMedications.length >= 40) return;
    setForm((current) => ({ ...current, currentMedications: [...current.currentMedications, { name: '', dosage: '' }] }));
  }

  function removeMedication(index) {
    setForm((current) => ({ ...current, currentMedications: current.currentMedications.filter((_item, itemIndex) => itemIndex !== index) }));
  }

  async function saveProfile(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    setFieldErrors({});
    const patch = {
      name: form.name.trim(),
      allergies: splitList(form.allergies),
      existingConditions: splitList(form.existingConditions),
      currentMedications: form.currentMedications.filter((item) => item.name.trim() || item.dosage.trim()).map((item) => ({ name: item.name.trim(), dosage: item.dosage.trim() })),
      emergencyContact: {
        name: form.emergencyName.trim(),
        phone: form.emergencyPhone.trim(),
        relation: form.emergencyRelation,
      },
    };
    if (form.age.trim()) patch.age = Number(form.age);
    if (form.gender) patch.gender = form.gender;
    if (form.bloodGroup) patch.bloodGroup = form.bloodGroup;
    if (form.phone.trim()) patch.phone = form.phone.trim();
    // The current API accepts medicalHistory updates but treats an empty value
    // as absent, so do not imply an empty string clears saved notes.
    if (form.medicalHistory.trim()) patch.medicalHistory = form.medicalHistory.trim();

    try {
      const response = await api.profile.update(patch);
      setProfile(response.user);
      setAuthUser(response.user);
      setForm(formFromProfile(response.user));
      setSuccess('Your profile was saved.');
    } catch (requestError) {
      setError(getApiError(requestError, 'Your profile could not be saved.'));
      setFieldErrors(getFieldErrors(requestError));
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="page-stack"><PageHeading eyebrow="ACCOUNT DETAILS" title="Your profile" subtitle="Keep your personal health details current." /><LoadingBlock label="Loading your profile…" /></div>;
  if (!profile) return <div className="page-stack"><PageHeading eyebrow="ACCOUNT DETAILS" title="Your profile" subtitle="Keep your personal health details current." />{error && <ErrorBlock message={error} onRetry={load} />}</div>;

  return (
    <div className="page-stack">
      <PageHeading eyebrow="ACCOUNT DETAILS" title="Your profile" subtitle="Manage the personal information used by your patient record and optional assistant context." action={<Link to="/emergency" className="button button-secondary"><HeartPulse size={16} /> Emergency QR <ArrowUpRight size={14} /></Link>} />
      {error && <Notice tone="error" title="Profile not saved">{error}</Notice>}
      {success && <Notice tone="success" title="Saved">{success}</Notice>}
      {profile.isDemo && <Notice tone="warning" title="Demo account">This profile is marked as demonstration data. Values in a demo account may be synthetic.</Notice>}

      <form className="page-stack" onSubmit={saveProfile}>
        <Panel>
          <PanelTitle title="Personal information" description="Your account email is read-only in the current API. Keep profile details accurate." action={<div className="profile-avatar-large"><UserRound size={20} /></div>} />
          <div className="profile-fields-grid">
            <Field label="Full name" id="profile-name" error={fieldErrors.name}><input id="profile-name" value={form.name} onChange={(event) => update('name', event.target.value)} maxLength={80} required /></Field>
            <Field label="Email address" id="profile-email" hint="Email changes are not available in the current account API."><input id="profile-email" type="email" value={profile.email || ''} readOnly disabled /></Field>
            <Field label="Age" id="profile-age" error={fieldErrors.age} hint={profile.age != null ? 'The current API does not clear a saved age when this field is blank.' : undefined}><input id="profile-age" type="number" min={1} max={120} step={1} value={form.age} onChange={(event) => update('age', event.target.value)} /></Field>
            <Field label="Gender" id="profile-gender" error={fieldErrors.gender} hint={profile.gender ? 'The current API can update this value but cannot clear it.' : undefined}><select id="profile-gender" value={form.gender} onChange={(event) => update('gender', event.target.value)}><option value="">Not provided</option>{GENDERS.map((item) => <option value={item} key={item}>{item}</option>)}</select></Field>
            <Field label="Blood group" id="profile-blood-group" error={fieldErrors.bloodGroup} hint={profile.bloodGroup ? 'The current API can update this value but cannot clear it.' : undefined}><select id="profile-blood-group" value={form.bloodGroup} onChange={(event) => update('bloodGroup', event.target.value)}><option value="">Not provided</option>{BLOOD_GROUPS.map((item) => <option value={item} key={item}>{item}</option>)}</select></Field>
            <Field label="Phone number" id="profile-phone" error={fieldErrors.phone} hint={profile.phone ? 'The current API can update this value but cannot clear it.' : undefined}><input id="profile-phone" type="tel" autoComplete="tel" value={form.phone} onChange={(event) => update('phone', event.target.value)} maxLength={30} /></Field>
          </div>
        </Panel>

        <Panel>
          <PanelTitle title="Health context" description="Use separate lines or commas to list allergies and existing conditions." />
          <div className="profile-fields-grid profile-fields-top-align">
            <Field label="Allergies" id="profile-allergies" error={fieldErrors.allergies} hint="Leave blank to remove the list."><textarea id="profile-allergies" rows={4} value={form.allergies} onChange={(event) => update('allergies', event.target.value)} placeholder="Enter only information you want in your record" /></Field>
            <Field label="Existing conditions" id="profile-conditions" error={fieldErrors.existingConditions} hint="Leave blank to remove the list."><textarea id="profile-conditions" rows={4} value={form.existingConditions} onChange={(event) => update('existingConditions', event.target.value)} placeholder="Enter only information you want in your record" /></Field>
            <Field label="Medical history notes" id="profile-history" className="profile-history-field" error={fieldErrors.medicalHistory} hint="The current API does not clear this field when submitted blank."><textarea id="profile-history" rows={5} maxLength={5000} value={form.medicalHistory} onChange={(event) => update('medicalHistory', event.target.value)} placeholder="Optional notes for your own health record" /></Field>
          </div>
        </Panel>

        <Panel>
          <PanelTitle title="Emergency contact" description="This information can be included in the on-device Emergency QR card if you choose. If entered, contact name and phone are required together." />
          <div className="profile-fields-grid">
            <Field label="Contact name" id="profile-emergency-name" error={fieldErrors['emergencyContact.name']}><input id="profile-emergency-name" value={form.emergencyName} onChange={(event) => update('emergencyName', event.target.value)} maxLength={120} /></Field>
            <Field label="Contact phone" id="profile-emergency-phone" error={fieldErrors['emergencyContact.phone']}><input id="profile-emergency-phone" type="tel" value={form.emergencyPhone} onChange={(event) => update('emergencyPhone', event.target.value)} maxLength={30} /></Field>
            <Field label="Relationship" id="profile-emergency-relation" error={fieldErrors['emergencyContact.relation']}><select id="profile-emergency-relation" value={form.emergencyRelation} onChange={(event) => update('emergencyRelation', event.target.value)}><option value="">Not provided</option>{RELATIONSHIPS.map((item) => <option value={item} key={item}>{item}</option>)}</select></Field>
          </div>
        </Panel>

        <Panel>
          <PanelTitle title="Current medications" description="Optional list of medicines you choose to keep in your profile." action={<Button type="button" variant="secondary" size="sm" onClick={addMedication} disabled={form.currentMedications.length >= 40}><Plus size={15} /> Add medicine</Button>} />
          {form.currentMedications.length === 0 ? <div className="profile-empty-medications"><span>No medication entries in this profile.</span><Button type="button" variant="quiet" size="sm" onClick={addMedication}><Plus size={14} /> Add one</Button></div> : <div className="medication-editor">{form.currentMedications.map((item, index) => <div className="medication-editor-row" key={`med-${index}`}><Field label={index === 0 ? 'Medicine name' : ''} id={`profile-med-name-${index}`} error={fieldErrors[`currentMedications[${index}].name`]}><input id={`profile-med-name-${index}`} value={item.name} onChange={(event) => updateMedication(index, 'name', event.target.value)} maxLength={120} placeholder="Medicine name" /></Field><Field label={index === 0 ? 'Dosage' : ''} id={`profile-med-dose-${index}`} error={fieldErrors[`currentMedications[${index}].dosage`]}><input id={`profile-med-dose-${index}`} value={item.dosage} onChange={(event) => updateMedication(index, 'dosage', event.target.value)} maxLength={60} placeholder="Dosage" /></Field><Button type="button" variant="quiet-danger" size="sm" onClick={() => removeMedication(index)} aria-label={`Remove medicine ${index + 1}`}><Trash2 size={15} /></Button></div>)}</div>}
        </Panel>

        {profile.latestRiskScore != null && <Panel className="profile-score-panel"><div><span className="eyebrow">LATEST SAVED MODEL SCORE</span><strong>{formatMetric(profile.latestRiskScore, '%')}</strong><span>{profile.latestRiskCategory || 'Not classified'} · generated from model output</span></div><Badge tone="neutral">Read only</Badge></Panel>}

        <div className="profile-save-row"><div><ShieldCheck size={16} /><span>Only fields supported by the current profile API are sent.</span></div><Button type="submit" disabled={saving}><Save size={16} />{saving ? 'Saving profile…' : 'Save profile'}</Button></div>
      </form>
    </div>
  );
}
