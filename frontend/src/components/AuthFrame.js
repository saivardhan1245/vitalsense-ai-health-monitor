import React from 'react';
import { HeartPulse, ShieldCheck, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ThemeButton } from './AppShell';

export default function AuthFrame({ children, mode = 'login' }) {
  return (
    <div className="auth-screen">
      <section className="auth-story">
        <div className="auth-brand"><div className="brand-mark"><HeartPulse size={22} /></div><strong>VitalSense</strong><span>PRO</span></div>
        <div className="auth-story-content">
          <div className="auth-orbit orbit-one" /><div className="auth-orbit orbit-two" />
          <div className="auth-story-badge"><Sparkles size={14} /> INTELLIGENT HEALTH MONITORING</div>
          <h1>Your health, understood<br /><span>beyond the numbers.</span></h1>
          <p>Monitor vital signs, discover meaningful health trends, explore experimental risk insights and receive AI-powered guidance — bringing your health information together in one place.</p>
          <div className="auth-promise"><ShieldCheck size={16} /><span>Private by design. Focused on your well-being.</span></div>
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
