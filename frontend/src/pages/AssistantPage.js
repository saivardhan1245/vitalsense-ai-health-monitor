import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api, getApiError } from '../api';
import { useAuth } from '../auth/AuthContext';
import '../styles/assistant.css';

const STORAGE_KEY = 'vitalsense_assistant_conversations_v1';

const SUGGESTED_PROMPTS = [
  'What does a blood pressure reading of 128/82 mmHg mean?',
  'How should I prepare for a fasting blood glucose test?',
  'What questions should I ask my doctor about cholesterol?',
];

function createConversation() {
  return {
    id: `conv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: 'New conversation',
    updatedAt: Date.now(),
    messages: [],
  };
}

function loadConversations() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [createConversation()];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : [createConversation()];
  } catch {
    return [createConversation()];
  }
}

function renderInlineMarkdown(text) {
  const parts = String(text || '').split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={idx} className="claude-inline-code">{part.slice(1, -1)}</code>;
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={idx}>{part.slice(1, -1)}</em>;
    }
    return part;
  });
}

function MarkdownText({ content }) {
  const blocks = String(content || '').split(/\n{2,}/);
  return (
    <div className="claude-markdown">
      {blocks.map((block, bIdx) => {
        const lines = block.split('\n');
        const isBulletList = lines.every((l) => /^\s*[-*]\s+/.test(l));
        const isOrderedList = lines.every((l) => /^\s*\d+\.\s+/.test(l));

        if (isBulletList) {
          return (
            <ul key={bIdx}>
              {lines.map((l, i) => (
                <li key={i}>{renderInlineMarkdown(l.replace(/^\s*[-*]\s+/, ''))}</li>
              ))}
            </ul>
          );
        }
        if (isOrderedList) {
          return (
            <ol key={bIdx}>
              {lines.map((l, i) => (
                <li key={i}>{renderInlineMarkdown(l.replace(/^\s*\d+\.\s+/, ''))}</li>
              ))}
            </ol>
          );
        }
        if (/^#{1,3}\s+/.test(block)) {
          const headingText = block.replace(/^#{1,3}\s+/, '');
          return <h4 key={bIdx}>{renderInlineMarkdown(headingText)}</h4>;
        }
        return (
          <p key={bIdx}>
            {lines.map((l, i) => (
              <React.Fragment key={i}>
                {i > 0 && <br />}
                {renderInlineMarkdown(l)}
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

export default function AssistantPage() {
  const { user } = useAuth();
  const [conversations, setConversations] = useState(loadConversations);
  const [activeId, setActiveId] = useState(() => loadConversations()[0]?.id || '');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [includeHealthContext, setIncludeHealthContext] = useState(false);
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState(null);
  const endRef = useRef(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations.slice(0, 25)));
    } catch {
      // Ignore storage quota errors.
    }
  }, [conversations]);

  useEffect(() => {
    let active = true;
    api.assistant.status()
      .then((res) => { if (active) setStatus(res); })
      .catch(() => { if (active) setStatus({ available: false }); });
    return () => { active = false; };
  }, []);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeId) || conversations[0],
    [conversations, activeId]
  );

  useEffect(() => {
    if (typeof endRef.current?.scrollIntoView === 'function') {
      endRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeConversation?.messages?.length, sending]);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => c.title.toLowerCase().includes(q));
  }, [conversations, searchQuery]);

  function startNewChat() {
    const fresh = createConversation();
    setConversations((prev) => [fresh, ...prev]);
    setActiveId(fresh.id);
    setDraft('');
  }

  function clearActiveConversation() {
    if (!activeConversation) return;
    setConversations((prev) =>
      prev.map((c) =>
        c.id === activeConversation.id
          ? { ...c, title: 'New conversation', messages: [], updatedAt: Date.now() }
          : c
      )
    );
  }

  async function sendMessage(textToSend, retryMessageId = null) {
    const message = String(textToSend || '').trim();
    if (!message || sending || !activeConversation) return;

    const convId = activeConversation.id;
    const baseMessages = retryMessageId
      ? activeConversation.messages.filter((m) => m.id !== retryMessageId)
      : activeConversation.messages;

    const history = baseMessages
      .filter((m) => !m.error)
      .map((m) => ({ role: m.role, content: m.content }));

    const userMsg = retryMessageId
      ? null
      : { id: `u-${Date.now()}`, role: 'user', content: message };

    const updatedMessages = userMsg ? [...baseMessages, userMsg] : baseMessages;
    const nextTitle =
      activeConversation.title === 'New conversation'
        ? message.slice(0, 42) + (message.length > 42 ? '…' : '')
        : activeConversation.title;

    setConversations((prev) =>
      prev.map((c) =>
        c.id === convId
          ? { ...c, title: nextTitle, messages: updatedMessages, updatedAt: Date.now() }
          : c
      )
    );
    if (!retryMessageId) setDraft('');
    setSending(true);

    try {
      const res = await api.assistant.chat({ message, includeHealthContext, history });
      const assistantMsg = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: res.reply,
        disclaimer: res.disclaimer,
        available: res.available,
        healthContextIncluded: Boolean(res.healthContextIncluded),
      };
      setConversations((prev) =>
        prev.map((c) =>
          c.id === convId
            ? { ...c, messages: [...updatedMessages, assistantMsg], updatedAt: Date.now() }
            : c
        )
      );
    } catch (err) {
      const errMsg = {
        id: `e-${Date.now()}`,
        role: 'assistant',
        error: true,
        retryText: message,
        content: getApiError(err, 'Unable to reach the assistant right now.'),
      };
      setConversations((prev) =>
        prev.map((c) =>
          c.id === convId
            ? { ...c, messages: [...updatedMessages, errMsg], updatedAt: Date.now() }
            : c
        )
      );
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage(draft);
    }
  }

  return (
    <div className="claude-workspace">
      <aside className={`claude-sidebar ${sidebarOpen ? 'open' : 'collapsed'}`} aria-label="Conversations">
        <div className="claude-sidebar-top">
          <button type="button" className="claude-new-chat" onClick={startNewChat}>
            <Plus size={16} />
            <span>New chat</span>
          </button>
          <button
            type="button"
            className="claude-icon-btn"
            onClick={() => setSidebarOpen(false)}
            aria-label="Collapse sidebar"
          >
            <PanelLeftClose size={16} />
          </button>
        </div>

        <div className="claude-search-wrap">
          <Search size={14} />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search conversations"
            aria-label="Search conversations"
          />
        </div>

        <div className="claude-conv-list">
          {filteredConversations.map((conv) => (
            <button
              key={conv.id}
              type="button"
              className={`claude-conv-item ${conv.id === activeConversation?.id ? 'active' : ''}`}
              onClick={() => setActiveId(conv.id)}
            >
              <MessageSquare size={14} />
              <span>{conv.title}</span>
            </button>
          ))}
        </div>

        <div className="claude-sidebar-footer">
          <div className="claude-user-pill">
            <span className="claude-user-avatar">{(user?.name || user?.email || 'U').slice(0, 1).toUpperCase()}</span>
            <div className="claude-user-meta">
              <strong>{user?.name || 'Patient'}</strong>
              <small>{status?.available ? 'VitalSense Assistant' : 'Educational mode'}</small>
            </div>
          </div>
        </div>
      </aside>

      <section className="claude-main">
        <header className="claude-topbar">
          {!sidebarOpen && (
            <button
              type="button"
              className="claude-icon-btn"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open sidebar"
            >
              <PanelLeftOpen size={17} />
            </button>
          )}
          <button
            type="button"
            className="claude-icon-btn claude-mobile-menu"
            onClick={() => setSidebarOpen((v) => !v)}
            aria-label="Toggle conversations"
          >
            <Menu size={17} />
          </button>
          <span className="claude-topbar-title">VitalSense Assistant</span>
          {activeConversation?.messages?.length > 0 && (
            <button
              type="button"
              className="claude-clear-btn"
              onClick={clearActiveConversation}
              aria-label="Clear conversation"
            >
              <Trash2 size={14} />
              <span>Clear</span>
            </button>
          )}
        </header>

        <div className="claude-scroll">
          <div className="claude-container">
            {activeConversation?.messages?.length === 0 ? (
              <div className="claude-welcome">
                <h1>How can I help you today?</h1>
                <p>
                  Ask about medical terminology, general health concepts, or optionally include your
                  recorded vitals and reports for educational context.
                </p>
                <div className="claude-chips">
                  {SUGGESTED_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="claude-chip"
                      onClick={() => sendMessage(prompt)}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="claude-thread" aria-live="polite">
                {activeConversation?.messages?.map((msg) => (
                  <div key={msg.id} className={`claude-msg claude-msg-${msg.role}`}>
                    {msg.role === 'user' ? (
                      <div className="claude-user-bubble">{msg.content}</div>
                    ) : (
                      <div className="claude-assistant-doc">
                        <MarkdownText content={msg.content} />
                        {msg.error && (
                          <button
                            type="button"
                            className="claude-retry-btn"
                            onClick={() => sendMessage(msg.retryText, msg.id)}
                          >
                            <RotateCcw size={13} />
                            <span>Retry</span>
                          </button>
                        )}
                        {msg.disclaimer && <p className="claude-disclaimer">{msg.disclaimer}</p>}
                      </div>
                    )}
                  </div>
                ))}
                {sending && (
                  <div className="claude-msg claude-msg-assistant">
                    <div className="claude-thinking">Thinking…</div>
                  </div>
                )}
                <div ref={endRef} />
              </div>
            )}
          </div>
        </div>

        <div className="claude-composer-wrap">
          <form
            className="claude-composer"
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage(draft);
            }}
          >
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask a health-information question…"
              rows={2}
              maxLength={2000}
              disabled={sending}
              aria-label="Message input"
            />
            <div className="claude-composer-bar">
              <label className="claude-context-toggle">
                <input
                  type="checkbox"
                  checked={includeHealthContext}
                  onChange={(e) => setIncludeHealthContext(e.target.checked)}
                  disabled={sending}
                />
                <ShieldCheck size={14} />
                <span>Include recent health context</span>
              </label>
              <button
                type="submit"
                className="claude-send-btn"
                disabled={sending || !draft.trim()}
                aria-label="Send message"
              >
                <ArrowUp size={16} />
              </button>
            </div>
          </form>
        </div>
      </section>
    </div>
  );
}
