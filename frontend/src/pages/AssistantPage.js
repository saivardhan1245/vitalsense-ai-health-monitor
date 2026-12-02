import React, { useEffect, useRef, useState } from 'react';
import { Bot, Check, CircleHelp, Send, ShieldCheck, UserRound } from 'lucide-react';
import { api, getApiError } from '../api';
import { Badge, Button, LoadingBlock, Notice, PageHeading, Panel } from '../components/ui';

export default function AssistantPage() {
  const [status, setStatus] = useState(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState('');
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [includeHealthContext, setIncludeHealthContext] = useState(false);
  const [sending, setSending] = useState(false);
  const [requestError, setRequestError] = useState('');
  const conversationRef = useRef(null);

  useEffect(() => {
    let active = true;
    api.assistant.status()
      .then((response) => { if (active) setStatus(response); })
      .catch((error) => { if (active) setStatusError(getApiError(error, 'Assistant status could not be loaded.')); })
      .finally(() => { if (active) setStatusLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (conversationRef.current) conversationRef.current.scrollTop = conversationRef.current.scrollHeight;
  }, [messages, sending]);

  async function submitQuestion(event) {
    event.preventDefault();
    const message = draft.trim();
    if (!message || sending) return;
    setDraft('');
    setRequestError('');
    setMessages((current) => [...current, { id: `${Date.now()}-user`, role: 'user', text: message }]);
    setSending(true);
    try {
      const response = await api.assistant.chat({ message, includeHealthContext });
      setMessages((current) => [...current, {
        id: `${Date.now()}-assistant`,
        role: 'assistant',
        text: response.reply,
        disclaimer: response.disclaimer,
        available: response.available,
        healthContextIncluded: response.healthContextIncluded,
      }]);
    } catch (error) {
      setRequestError(getApiError(error, 'The assistant could not respond to that request.'));
    } finally {
      setSending(false);
    }
  }

  function clearConversation() {
    setMessages([]);
    setRequestError('');
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="OPTIONAL EDUCATIONAL SUPPORT" title="Health assistant" subtitle="Ask general health-information questions. The assistant is not a clinician and does not diagnose or prescribe." action={<Badge tone={status?.available ? 'success' : 'warning'}>{statusLoading ? 'Checking status…' : status?.available ? 'Configured' : 'Unavailable'}</Badge>} />
      {statusError && <Notice tone="error" title="Assistant status unavailable">{statusError}</Notice>}
      {!statusLoading && status && !status.available && <Notice tone="warning" title="No AI response will be generated">{status.message || 'The optional assistant is not configured on this server. You can still use your other health tools.'}</Notice>}
      {requestError && <Notice tone="error" title="Message not sent">{requestError}</Notice>}

      <Panel className="assistant-panel">
        <div className="assistant-header"><div className="assistant-avatar"><Bot size={20} /></div><div><strong>VitalSense Assistant</strong><span>{status?.available ? 'Educational information · not clinical care' : statusLoading ? 'Checking service status' : 'Service unavailable'}</span></div><div className={`assistant-online-dot ${status?.available ? 'assistant-online' : ''}`} title={status?.available ? 'Configured' : 'Unavailable'} /></div>
        <div className="assistant-conversation" ref={conversationRef} aria-live="polite" aria-label="Assistant conversation">
          {messages.length === 0 ? <div className="assistant-welcome"><div className="assistant-welcome-icon"><CircleHelp size={25} /></div><h2>What would you like to understand?</h2><p>Ask about health terms, measurements or how to prepare questions for a care professional.</p><div className="assistant-safety-note"><ShieldCheck size={15} /><span>Health context is only included if you choose to share it for a message.</span></div></div> : messages.map((message) => <div className={`chat-message chat-${message.role}`} key={message.id}><div className="chat-message-avatar">{message.role === 'user' ? <UserRound size={15} /> : <Bot size={15} />}</div><div className="chat-bubble"><div className="chat-sender">{message.role === 'user' ? 'You' : 'VitalSense Assistant'}{message.role === 'assistant' && <Badge tone={message.available ? 'success' : 'warning'}>{message.available ? 'Generated' : 'Fallback'}</Badge>}</div><p>{message.text}</p>{message.healthContextIncluded && <div className="context-shared-label"><ShieldCheck size={13} /> Health context included by your choice</div>}{message.disclaimer && <small>{message.disclaimer}</small>}</div></div>)}
          {sending && <div className="chat-message chat-assistant"><div className="chat-message-avatar"><Bot size={15} /></div><div className="chat-bubble"><LoadingBlock label="Preparing a response…" compact /></div></div>}
        </div>
        <form className="assistant-compose" onSubmit={submitQuestion}>
          <label className="visually-hidden" htmlFor="assistant-message">Your question</label>
          <textarea id="assistant-message" value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={1600} rows={3} placeholder="Ask a health-information question…" disabled={sending} />
          <div className="assistant-compose-bottom"><label className="context-consent"><input type="checkbox" checked={includeHealthContext} onChange={(event) => setIncludeHealthContext(event.target.checked)} disabled={sending} /><span><ShieldCheck size={14} /> Include my recent health context with this question</span></label><div className="assistant-send-area"><span>{draft.length}/1600</span><Button type="submit" disabled={sending || !draft.trim()}><Send size={15} />{sending ? 'Sending…' : 'Send'}</Button></div></div>
        </form>
        <div className="assistant-panel-footer"><span><Check size={14} /> Conversation is kept only while this page is open.</span><button type="button" className="text-button" onClick={clearConversation} disabled={messages.length === 0}>Clear conversation</button></div>
      </Panel>
      <Notice tone="info" title="Urgent symptoms need urgent care">If you are experiencing severe or rapidly worsening symptoms, contact local emergency services or a qualified clinician promptly.</Notice>
    </div>
  );
}
