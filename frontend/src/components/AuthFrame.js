import React from 'react';
import { HeartPulse, LockKeyhole, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ThemeButton } from './AppShell';

export default function AuthFrame({ children, mode = 'login' }) {
  return (
    <div className="auth-screen">
      <section className="auth-story">
        <div className="auth-brand"><div className="brand-mark"><HeartPulse size={22} /></div><strong>VitalSense</strong><span>PRO</span></div>
        <div className="auth-story-content">
          <div className="auth-orbit orbit-one" /><div className="auth-orbit orbit-two" />
          <div className="auth-story-badge"><Sparkles size={14} /> PERSONAL HEALTH, IN CONTEXT</div>
          <h1>Clarity for your<br /><span>health journey.</span></h1>
          <p>A private space to understand your readings, organize reports and stay connected to your care routine.</p>
          <div className="auth-promise"><LockKeyhole size={16} /><span>Your information is scoped to your account.</span></div>
        </div>
        <div className="auth-story-footer">© {new Date().getFullYear()} VitalSense Pro</div>
      </section>

      <section className="auth-form-region">
        <div className="auth-region-actions"><span>{mode === 'login' ? 'New to VitalSense?' : 'Already have an account?'}</span><Link to={mode === 'login' ? '/register' : '/login'}>{mode === 'login' ? 'Create account' : 'Sign in'}</Link><ThemeButton compact /></div>
        <div className="auth-card-wrap">{children}</div>
        <div className="auth-footnote">For education and organization only. Always seek advice from a qualified clinician.</div>
      </section>
    </div>
  );
}
