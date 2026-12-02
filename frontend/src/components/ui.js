import React from 'react';
import { AlertCircle, CheckCircle2, LoaderCircle, X } from 'lucide-react';

export function PageHeading({ eyebrow, title, subtitle, action, className = '' }) {
  return (
    <div className={`page-heading ${className}`}>
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {action && <div className="page-heading-action">{action}</div>}
    </div>
  );
}

export function Panel({ children, className = '', ...props }) {
  return <section className={`panel ${className}`} {...props}>{children}</section>;
}

export function PanelTitle({ title, description, action, className = '' }) {
  return (
    <div className={`panel-title-row ${className}`}>
      <div>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {action && <div className="panel-title-action">{action}</div>}
    </div>
  );
}

export function Button({ children, variant = 'primary', size = 'md', className = '', type = 'button', ...props }) {
  return <button className={`button button-${variant} button-${size} ${className}`} type={type} {...props}>{children}</button>;
}

export function Field({ label, id, error, hint, children, className = '' }) {
  return (
    <div className={`form-field ${className}`}>
      {label && <label htmlFor={id}>{label}</label>}
      {children}
      {error && <span className="field-error" role="alert">{error}</span>}
      {!error && hint && <span className="field-hint">{hint}</span>}
    </div>
  );
}

export function Notice({ tone = 'info', title, children, onDismiss, className = '' }) {
  const Icon = tone === 'success' ? CheckCircle2 : AlertCircle;
  return (
    <div className={`notice notice-${tone} ${className}`} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon size={18} aria-hidden="true" />
      <div className="notice-content">
        {title && <strong>{title}</strong>}
        {children && <div>{children}</div>}
      </div>
      {onDismiss && <button type="button" className="icon-button notice-dismiss" aria-label="Dismiss message" onClick={onDismiss}><X size={16} /></button>}
    </div>
  );
}

export function LoadingBlock({ label = 'Loading your health data…', compact = false }) {
  return (
    <div className={`state-block state-loading ${compact ? 'state-compact' : ''}`} role="status" aria-live="polite">
      <LoaderCircle size={22} className="spin" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function EmptyBlock({ icon: Icon, title, description, action, className = '' }) {
  return (
    <div className={`state-block state-empty ${className}`}>
      {Icon && <div className="empty-icon"><Icon size={22} aria-hidden="true" /></div>}
      <div>
        <strong>{title}</strong>
        {description && <p>{description}</p>}
      </div>
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}

export function ErrorBlock({ message, onRetry, className = '' }) {
  return (
    <div className={`state-block state-error ${className}`} role="alert">
      <AlertCircle size={20} aria-hidden="true" />
      <span>{message || 'This section could not be loaded.'}</span>
      {onRetry && <Button variant="quiet" size="sm" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

export function Badge({ children, tone = 'neutral', className = '' }) {
  return <span className={`badge badge-${tone} ${className}`}>{children}</span>;
}

export function severityTone(value) {
  const severity = String(value || '').toLowerCase();
  if (severity === 'critical' || severity === 'high') return 'danger';
  if (severity === 'warning' || severity === 'moderate' || severity === 'missed') return 'warning';
  if (severity === 'info' || severity === 'normal' || severity === 'taken') return 'success';
  return 'neutral';
}

export function formatDate(value, options = {}) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', ...options }).format(date);
}

export function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function formatMetric(value, unit = '') {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `${Number.isInteger(value) ? value : value.toFixed(1)}${unit ? ` ${unit}` : ''}`;
}

export function Modal({ title, description, onClose, children, footer, wide = false }) {
  React.useEffect(() => {
    function onKeyDown(event) {
      if (event.key === 'Escape') onClose?.();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}>
      <section className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <header className="modal-header">
          <div>
            <h2 id="modal-title">{title}</h2>
            {description && <p>{description}</p>}
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close dialog"><X size={18} /></button>
        </header>
        <div className="modal-content">{children}</div>
        {footer && <footer className="modal-footer">{footer}</footer>}
      </section>
    </div>
  );
}
