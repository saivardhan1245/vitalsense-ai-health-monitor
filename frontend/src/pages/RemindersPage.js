import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CalendarClock, Check, Clock3, Edit3, Pill, Plus, Trash2, X } from 'lucide-react';
import { api, getApiError, getFieldErrors } from '../api';
import { Badge, Button, EmptyBlock, ErrorBlock, Field, formatDate, formatDateTime, LoadingBlock, Modal, Notice, PageHeading, Panel, PanelTitle } from '../components/ui';

const FREQUENCIES = [
  { value: 'once_daily', label: 'Once daily', count: 1 },
  { value: 'twice_daily', label: 'Twice daily', count: 2 },
  { value: 'three_times_daily', label: 'Three times daily', count: 3 },
  { value: 'as_needed', label: 'As needed', count: 0 },
];

const todayLocal = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const localDateInput = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

// Send noon UTC for a date-only selection so normal timezone offsets preserve
// the intended calendar day before the API normalizes its server-local date.
const dateAtNoonUtc = (value) => value ? new Date(`${value}T12:00:00.000Z`).toISOString() : null;

const emptyForm = () => ({ medicineName: '', dosage: '', frequency: 'once_daily', reminderTimes: '', startDate: todayLocal(), endDate: '' });

function frequencyLabel(value) {
  return FREQUENCIES.find((item) => item.value === value)?.label || value;
}

export default function RemindersPage() {
  const [reminders, setReminders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [requestError, setRequestError] = useState('');
  const [success, setSuccess] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [fieldErrors, setFieldErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [busyKey, setBusyKey] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const response = await api.reminders.list({ limit: 100 });
      setReminders(response.reminders || []);
    } catch (error) {
      setLoadError(getApiError(error, 'Your reminders could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  function openCreate() {
    setEditing(null);
    setForm(emptyForm());
    setFieldErrors({});
    setRequestError('');
    setModalOpen(true);
  }

  function openEdit(reminder) {
    setEditing(reminder);
    setForm({
      medicineName: reminder.medicineName || '',
      dosage: reminder.dosage || '',
      frequency: reminder.frequency || 'once_daily',
      reminderTimes: (reminder.reminderTimes || []).join(', '),
      startDate: localDateInput(reminder.startDate),
      endDate: localDateInput(reminder.endDate),
    });
    setFieldErrors({});
    setRequestError('');
    setModalOpen(true);
  }

  function changeForm(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => ({ ...current, [field]: undefined }));
  }

  async function saveReminder(event) {
    event.preventDefault();
    setSaving(true);
    setFieldErrors({});
    setRequestError('');
    setSuccess('');
    const reminderTimes = form.frequency === 'as_needed' ? [] : form.reminderTimes.split(',').map((time) => time.trim()).filter(Boolean);
    const payload = {
      medicineName: form.medicineName.trim(),
      dosage: form.dosage.trim(),
      frequency: form.frequency,
      reminderTimes,
      startDate: dateAtNoonUtc(form.startDate),
      endDate: form.endDate ? dateAtNoonUtc(form.endDate) : null,
    };
    try {
      if (editing) {
        await api.reminders.update(editing._id, payload);
        setSuccess('Reminder schedule updated.');
      } else {
        await api.reminders.create(payload);
        setSuccess('Reminder schedule created.');
      }
      setModalOpen(false);
      await load();
    } catch (error) {
      setRequestError(getApiError(error, 'The reminder could not be saved.'));
      setFieldErrors(getFieldErrors(error));
    } finally {
      setSaving(false);
    }
  }

  async function markDose(reminder, scheduledFor, status) {
    const key = `${reminder._id}:${scheduledFor}`;
    setBusyKey(key);
    setRequestError('');
    setSuccess('');
    try {
      await api.reminders.markDose(reminder._id, { scheduledFor, status });
      setSuccess(`Dose marked ${status}.`);
      await load();
    } catch (error) {
      setRequestError(getApiError(error, 'Dose status could not be updated.'));
    } finally {
      setBusyKey('');
    }
  }

  async function deactivate(reminder) {
    if (!window.confirm(`Deactivate the ${reminder.medicineName} reminder? Dose history will be retained.`)) return;
    setBusyKey(reminder._id);
    setRequestError('');
    setSuccess('');
    try {
      await api.reminders.deactivate(reminder._id);
      setSuccess('Reminder deactivated. Its dose history was preserved.');
      await load();
    } catch (error) {
      setRequestError(getApiError(error, 'The reminder could not be deactivated.'));
    } finally {
      setBusyKey('');
    }
  }

  const activeCount = reminders.filter((reminder) => reminder.active).length;

  return (
    <div className="page-stack">
      <PageHeading eyebrow="YOUR ROUTINE" title="Medication reminders" subtitle="Manage your schedules and update the status of doses created by the reminder service." action={<Button onClick={openCreate}><Plus size={16} /> Add reminder</Button>} />
      {requestError && <Notice tone="error" title="Reminder request failed">{requestError}</Notice>}
      {success && <Notice tone="success" title="Updated">{success}</Notice>}

      <div className="reminder-overview-grid">
        <Panel className="reminder-overview-card"><div className="reminder-overview-icon"><Pill size={19} /></div><div><span className="eyebrow">ACTIVE SCHEDULES</span><strong>{loading ? '—' : activeCount}</strong><small>Only schedules currently active</small></div></Panel>
        <Panel className="reminder-overview-card"><div className="reminder-overview-icon reminder-overview-blue"><Clock3 size={19} /></div><div><span className="eyebrow">TIMEZONE</span><strong className="timezone-value">Service local time</strong><small>Schedule times follow the API server's local timezone.</small></div></Panel>
      </div>

      <Panel>
        <PanelTitle title="Your schedules" description="Pending dose entries appear when the reminder scheduler reaches a scheduled time." action={<Badge tone="neutral">{reminders.length} total</Badge>} />
        {loading ? <LoadingBlock /> : loadError ? <ErrorBlock message={loadError} onRetry={load} /> : reminders.length === 0 ? <EmptyBlock icon={Pill} title="No medication reminders yet" description="Add a schedule you want the app to help you track. This does not change any clinician-prescribed instructions." action={<Button variant="secondary" size="sm" onClick={openCreate}><Plus size={15} /> Add reminder</Button>} /> : (
          <div className="reminder-list">{reminders.map((reminder) => {
            const pendingDoses = (reminder.history || []).filter((dose) => dose.status === 'pending').sort((a, b) => new Date(a.scheduledFor) - new Date(b.scheduledFor));
            const lastDose = reminder.lastDose;
            return <article className={`reminder-card ${reminder.active ? '' : 'reminder-card-inactive'}`} key={reminder._id}>
              <div className="reminder-card-top"><div className="reminder-medicine-icon"><Pill size={19} /></div><div className="reminder-title"><h3>{reminder.medicineName}</h3><span>{reminder.dosage}</span></div><Badge tone={reminder.active ? 'success' : 'neutral'}>{reminder.active ? 'Active' : 'Inactive'}</Badge><div className="reminder-card-actions">{reminder.active && <Button size="sm" variant="quiet" onClick={() => openEdit(reminder)} aria-label={`Edit ${reminder.medicineName} reminder`}><Edit3 size={15} /></Button>}{reminder.active && <Button size="sm" variant="quiet-danger" onClick={() => deactivate(reminder)} disabled={busyKey === reminder._id} aria-label={`Deactivate ${reminder.medicineName} reminder`}><Trash2 size={15} /></Button>}</div></div>
              <div className="reminder-details-grid"><div><span>Frequency</span><strong>{frequencyLabel(reminder.frequency)}</strong></div><div><span>Scheduled times</span><strong>{reminder.frequency === 'as_needed' ? 'No fixed time' : (reminder.reminderTimes || []).join(' · ') || '—'}</strong></div><div><span>Starts</span><strong>{formatDate(reminder.startDate)}</strong></div><div><span>Next schedule</span><strong>{reminder.nextScheduledFor ? formatDateTime(reminder.nextScheduledFor) : 'Not scheduled'}</strong></div></div>
              {pendingDoses.length > 0 && <div className="pending-dose-list"><div className="pending-dose-heading"><Bell size={15} /> Pending doses <Badge tone="warning">{pendingDoses.length}</Badge></div>{pendingDoses.map((dose) => <div className="pending-dose-row" key={`${reminder._id}-${dose.scheduledFor}`}><span>{formatDateTime(dose.scheduledFor)}</span><div><Button size="sm" variant="secondary" onClick={() => markDose(reminder, dose.scheduledFor, 'taken')} disabled={busyKey === `${reminder._id}:${dose.scheduledFor}`}><Check size={14} /> Taken</Button><Button size="sm" variant="quiet" onClick={() => markDose(reminder, dose.scheduledFor, 'missed')} disabled={busyKey === `${reminder._id}:${dose.scheduledFor}`}><X size={14} /> Missed</Button></div></div>)}</div>}
              <div className="reminder-card-bottom"><span><CalendarClock size={14} /> Ends {reminder.endDate ? formatDate(reminder.endDate) : 'No end date'}</span><span>Last dose {lastDose ? `${lastDose.status} · ${formatDateTime(lastDose.scheduledFor)}` : 'No dose recorded'}</span></div>
            </article>;
          })}</div>
        )}
      </Panel>

      <Notice tone="info" title="Reminder support, not medical advice">Schedules help you record a routine. Follow your clinician's instructions and ask them before making medication changes.</Notice>

      {modalOpen && <Modal title={editing ? 'Edit reminder' : 'Add a reminder'} description="Enter the schedule you want to track. Fixed-time schedules use the service's local timezone." onClose={() => setModalOpen(false)}>
        {requestError && <Notice tone="error" title="Please review the form">{requestError}</Notice>}
        <form className="stack-form reminder-form" onSubmit={saveReminder}>
          <Field label="Medicine name" id="reminder-name" error={fieldErrors.medicineName}><input id="reminder-name" value={form.medicineName} onChange={(event) => changeForm('medicineName', event.target.value)} maxLength={120} required /></Field>
          <Field label="Dosage" id="reminder-dosage" error={fieldErrors.dosage}><input id="reminder-dosage" value={form.dosage} onChange={(event) => changeForm('dosage', event.target.value)} maxLength={60} placeholder="As written on your prescription" required /></Field>
          <Field label="Frequency" id="reminder-frequency" error={fieldErrors.frequency}><select id="reminder-frequency" value={form.frequency} onChange={(event) => changeForm('frequency', event.target.value)}>{FREQUENCIES.map((frequency) => <option key={frequency.value} value={frequency.value}>{frequency.label}</option>)}</select></Field>
          {form.frequency !== 'as_needed' && <Field label="Reminder times" id="reminder-times" hint={`Enter ${FREQUENCIES.find((item) => item.value === form.frequency)?.count} distinct times in 24-hour format, separated by commas (for example 08:30).`} error={fieldErrors.reminderTimes}><input id="reminder-times" value={form.reminderTimes} onChange={(event) => changeForm('reminderTimes', event.target.value)} placeholder="HH:MM" /></Field>}
          <div className="two-col-fields"><Field label="Start date" id="reminder-start-date" error={fieldErrors.startDate}><input id="reminder-start-date" type="date" value={form.startDate} onChange={(event) => changeForm('startDate', event.target.value)} required /></Field><Field label="End date (optional)" id="reminder-end-date" error={fieldErrors.endDate}><input id="reminder-end-date" type="date" value={form.endDate} onChange={(event) => changeForm('endDate', event.target.value)} /></Field></div>
          {fieldErrors.body && <Notice tone="error">{fieldErrors.body}</Notice>}
          <div className="form-actions"><Button type="submit" disabled={saving}><Check size={15} />{saving ? 'Saving…' : editing ? 'Save changes' : 'Create schedule'}</Button><Button variant="quiet" onClick={() => setModalOpen(false)} disabled={saving}>Cancel</Button></div>
        </form>
      </Modal>}
    </div>
  );
}
