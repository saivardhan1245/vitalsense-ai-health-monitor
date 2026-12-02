import React, { useState } from 'react';
import { ArrowRight, Eye, EyeOff, Mail } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { getApiError } from '../api';
import AuthFrame from '../components/AuthFrame';
import { Button, Field, Notice } from '../components/ui';
import { useAuth } from '../auth/AuthContext';

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ email: '', password: '' });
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
      await login({ email: form.email.trim(), password: form.password });
      const destination = location.state?.from?.pathname || '/dashboard';
      navigate(destination, { replace: true });
    } catch (requestError) {
      setError(getApiError(requestError, 'Sign in could not be completed.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthFrame mode="login">
      <div className="auth-form-heading">
        <div className="auth-form-eyebrow">WELCOME BACK</div>
        <h2>Sign in to your space</h2>
        <p>Pick up where you left off with your health journey.</p>
      </div>
      {error && <Notice tone="error" title="We couldn't sign you in">{error}</Notice>}
      <form className="stack-form auth-form" onSubmit={handleSubmit}>
        <Field label="Email address" id="login-email">
          <div className="input-icon-wrap"><Mail size={17} aria-hidden="true" /><input id="login-email" type="email" autoComplete="email" placeholder="you@example.com" value={form.email} onChange={(event) => update('email', event.target.value)} required /></div>
        </Field>
        <Field label="Password" id="login-password">
          <div className="input-icon-wrap password-wrap"><input id="login-password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter your password" value={form.password} onChange={(event) => update('password', event.target.value)} required /><button type="button" className="password-toggle" onClick={() => setShowPassword((current) => !current)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div>
        </Field>
        <div className="form-row-between"><span className="field-hint">Use the credentials you chose when you registered.</span><span className="form-muted-link">Secure sign-in</span></div>
        <Button type="submit" className="auth-submit" disabled={submitting}>{submitting ? 'Signing in…' : 'Sign in'} {!submitting && <ArrowRight size={17} />}</Button>
      </form>
      <p className="auth-switch-mobile">New to VitalSense? <Link to="/register">Create an account</Link></p>
    </AuthFrame>
  );
}
