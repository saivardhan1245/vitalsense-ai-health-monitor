import React, { useState } from 'react';
import { ArrowRight, Eye, EyeOff, Mail, UserRound } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { getApiError } from '../api';
import AuthFrame from '../components/AuthFrame';
import { Button, Field, Notice } from '../components/ui';
import { useAuth } from '../auth/AuthContext';

export default function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
    if (error) setError('');
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      await register({ name: form.name.trim(), email: form.email.trim(), password: form.password });
      navigate('/dashboard', { replace: true });
    } catch (requestError) {
      setError(getApiError(requestError, 'Your account could not be created.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthFrame mode="register">
      <div className="auth-form-heading">
        <div className="auth-form-eyebrow">A MORE CONNECTED CARE ROUTINE</div>
        <h2>Create your account</h2>
        <p>Start with the essentials. You can add health details later.</p>
      </div>
      {error && <Notice tone="error" title="Account creation failed">{error}</Notice>}
      <form className="stack-form auth-form" onSubmit={handleSubmit}>
        <Field label="Full name" id="register-name">
          <div className="input-icon-wrap"><UserRound size={17} aria-hidden="true" /><input id="register-name" type="text" autoComplete="name" placeholder="Your name" value={form.name} onChange={(event) => update('name', event.target.value)} minLength={2} maxLength={80} required /></div>
        </Field>
        <Field label="Email address" id="register-email">
          <div className="input-icon-wrap"><Mail size={17} aria-hidden="true" /><input id="register-email" type="email" autoComplete="email" placeholder="you@example.com" value={form.email} onChange={(event) => update('email', event.target.value)} required /></div>
        </Field>
        <Field label="Password" id="register-password" hint="At least 8 characters, including a letter and a number.">
          <div className="input-icon-wrap password-wrap"><input id="register-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" placeholder="Create a password" value={form.password} onChange={(event) => update('password', event.target.value)} minLength={8} maxLength={128} required /><button type="button" className="password-toggle" onClick={() => setShowPassword((current) => !current)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div>
        </Field>
        <Button type="submit" className="auth-submit" disabled={submitting}>{submitting ? 'Creating account…' : 'Create account'} {!submitting && <ArrowRight size={17} />}</Button>
      </form>
      <p className="auth-switch-mobile">Already have an account? <Link to="/login">Sign in</Link></p>
    </AuthFrame>
  );
}
