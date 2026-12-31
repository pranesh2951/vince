import { Plus, Send, Sparkles, Square, Trash2, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ChatMessage, ConversationSummary, ModelInfo } from '../types/vince';

interface ConversationPanelProps {
  connected: boolean;
  models: ModelInfo[];
  selectedModel: string;
  conversations: ConversationSummary[];
  activeConvId: string | null;
  messages: ChatMessage[];
  sending: boolean;
  onSelectConv: (id: string) => void;
  onNewConv: () => void;
  onDeleteConv: (id: string) => void;
  onSend: (content: string) => Promise<void>;
  onStop: () => void;
  onSummarize: () => Promise<void>;
  onSpeak: (text: string) => void;
  speaking: boolean;
  onStopSpeak: () => void;
}

export function ConversationPanel({
  connected,
  selectedModel,
  conversations,
  activeConvId,
  messages,
  sending,
  onSelectConv,
  onNewConv,
  onDeleteConv,
  onSend,
  onStop,
  onSummarize,
  onSpeak,
  speaking,
  onStopSpeak,
}: ConversationPanelProps) {
  const [input, setInput] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const activeConv = conversations.find((c) => c.id === activeConvId) ?? null;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const txt = input.trim();
    if (!txt || sending || !connected) return;
    setErr(null);
    setInput('');
    try {
      await onSend(txt);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Send failed');
    }
  }

  return (
    <div className="chat-layout">
      <div className="chat-sidebar" aria-label="Conversations">
        <button
          type="button"
          className="btn btn-primary"
          style={{ width: '100%', justifyContent: 'center', marginBottom: 10 }}
          disabled={!connected}
          onClick={onNewConv}
        >
          <Plus size={13} /> New session
        </button>
        {conversations.length === 0 ? (
          <div className="empty-state" style={{ padding: 10 }}>No saved sessions yet.</div>
        ) : (
          <div className="data-list">
            {conversations.map((c) => (
              <div
                key={c.id}
                className={`conv-item${c.id === activeConvId ? ' active' : ''}`}
              >
                <button
                  type="button"
                  className="conv-select"
                  onClick={() => onSelectConv(c.id)}
                >
                  <div className="data-row-title" style={{ fontSize: 12 }}>{c.title}</div>
                  <div className="data-row-sub">
                    {c.message_count} msg · {c.model}
                  </div>
                </button>
                <button
                  type="button"
                  className="btn btn-icon"
                  title="Delete conversation"
                  aria-label={`Delete ${c.title}`}
                  onClick={() => onDeleteConv(c.id)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="chat-main">
        <div className="chat-head">
          <div>
            <div className="section-title">{activeConv?.title ?? 'Start a conversation'}</div>
            <div className="section-meta">
              Model: {selectedModel || 'Auto'} · Persistent SQLite + RAG context
            </div>
          </div>
          {activeConvId && messages.length > 0 && (
            <button
              type="button"
              className="btn"
              disabled={!connected || sending}
              onClick={() => void onSummarize()}
            >
              <Sparkles size={12} /> Summarize
            </button>
          )}
        </div>

        {activeConv?.summary && (
          <div className="conv-summary">
            <span className="badge cyan" style={{ marginBottom: 4 }}>SESSION SUMMARY</span>
            <div style={{ whiteSpace: 'pre-wrap' }}>{activeConv.summary}</div>
          </div>
        )}

        <div className="chat-messages">
          {messages.length === 0 ? (
            <div className="empty-state">
              Send a message below to start a multi-turn conversation grounded in your local RAG
              index and saved to SQLite. Every reply reports real local latency (`ms`) and source
              provenance.
            </div>
          ) : (
            messages.map((m) => (
              <div key={m.id} className={`msg-bubble ${m.role}`}>
                <div className="msg-meta">
                  <span>{m.role === 'user' ? 'You' : `VINCE · ${m.model_used ?? 'local'}`}</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {m.latency_ms != null && <span>{m.latency_ms} ms</span>}
                    {m.role === 'assistant' && (
                      <button
                        type="button"
                        className="btn btn-icon"
                        style={{ padding: 2 }}
                        title={speaking ? 'Stop speaking' : 'Read aloud (TTS)'}
                        onClick={() => (speaking ? onStopSpeak() : onSpeak(m.content))}
                      >
                        {speaking ? <VolumeX size={13} /> : <Volume2 size={13} />}
                      </button>
                    )}
                  </div>
                </div>
                <div className="msg-body">{m.content}</div>
                {m.sources.length > 0 && (
                  <div className="msg-sources">
                    {m.sources.slice(0, 3).map((s, idx) => (
                      <span key={`${m.id}-s-${idx}`} className="badge">
                        {s.split('\\').pop()}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
          {sending && (
            <div className="msg-bubble assistant">
              <div className="msg-meta"><span>VINCE · generating locally...</span></div>
              <div className="section-meta">Inferring via Ollama (`think: false`). Click Stop to cancel.</div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {err && (
          <div className="section-meta" style={{ color: 'var(--accent-rose)', padding: '4px 12px' }}>
            {err}
          </div>
        )}

        <form className="chat-composer" onSubmit={submit}>
          <input
            className="command-input"
            placeholder={connected ? 'Message VINCE in this session...' : 'Backend offline'}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={!connected || sending}
          />
          {sending ? (
            <button type="button" className="btn btn-danger" onClick={onStop}>
              <Square size={13} /> Stop
            </button>
          ) : (
            <button type="submit" className="btn btn-primary" disabled={!connected || !input.trim()}>
              <Send size={13} /> Send
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
