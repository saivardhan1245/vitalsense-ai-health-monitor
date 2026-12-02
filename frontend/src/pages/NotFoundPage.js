import React from 'react';
import { ArrowLeft, HeartPulse } from 'lucide-react';
import { Link } from 'react-router-dom';

export default function NotFoundPage() {
  return (
    <main className="not-found-screen">
      <div className="brand-mark"><HeartPulse size={22} /></div>
      <span className="eyebrow">404 · PAGE NOT FOUND</span>
      <h1>This page isn't in your health space.</h1>
      <p>The address may have changed, or you may not have access to this page.</p>
      <Link to="/" className="button button-primary"><ArrowLeft size={16} /> Return to VitalSense</Link>
    </main>
  );
}
