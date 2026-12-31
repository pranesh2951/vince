import { useEffect, useState } from 'react';
import { HeartHandshake, KeyRound, Play, Sparkles, Workflow } from 'lucide-react';
import { vinceApi } from '../services/api';

export function BrainConfigPanel({
  ollamaModels,
  selectedModel,
  onSelectModel,
  onConfigChanged,
}: {
  ollamaModels: string[];
  selectedModel: string;
  onSelectModel: (m: string) => void;
  onConfigChanged: (mode: 'local' | 'api') => void;
}) {
  const [mode, setMode] = useState<'local' | 'api'>('local');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [apiModel, setApiModel] = useState('gpt-4o-mini');
  const [apiKey, setApiKey] = useState('');
  const [masked, setMasked] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [testReply, setTestReply] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    vinceApi
      .getBrainConfig()
      .then((c) => {
        setMode(c.mode);
        setBaseUrl(c.api_base_url);
        setApiModel(c.api_model);
        setMasked(c.api_key_masked);
        onConfigChanged(c.mode);
      })
      .catch(() => {});
  }, [onConfigChanged]);

  async function save(clear = false) {
    setBusy(true);
    setStatus(null);
    try {
      const res = await vinceApi.updateBrainConfig({
        mode: clear ? 'local' : mode,
        api_base_url: baseUrl,
        api_model: apiModel,
        api_key: apiKey || undefined,
        clear_key: clear,
      });
      setMode(res.mode);
      setMasked(res.api_key_masked);
      setApiKey('');
      onConfigChanged(res.mode);
      setStatus(
        res.mode === 'api'
          ? `Central Brain switched to API mode (${res.api_model}). Key kept in memory only.`
          : 'Central Brain running on 100% local Ollama model ($0 cost).',
      );
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Failed to save Brain config.');
    } finally {
      setBusy(false);
    }
  }

  async function testAsk() {
    setBusy(true);
    setTestReply(null);
    try {
      const res = await vinceApi.askBrain('Introduce yourself in one calm sentence.', selectedModel || null);
      setTestReply(`[${res.model_used}] ${res.reply}`);
    } catch (err) {
      setTestReply(err instanceof Error ? err.message : 'Brain test failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="section-meta">
        Choose VINCE&rsquo;s <strong>Central Brain</strong>: run <strong>100% locally via Ollama</strong> or optionally connect an OpenAI-compatible <strong>API Key</strong> (never persisted to disk or shared silently).
      </div>
      <div className="two-col">
        <button
          type="button"
          className={`btn${mode === 'local' ? ' btn-primary' : ''}`}
          onClick={() => setMode('local')}
        >
          Local AI Model (Ollama)
        </button>
        <button
          type="button"
          className={`btn${mode === 'api' ? ' btn-primary' : ''}`}
          onClick={() => setMode('api')}
        >
          <KeyRound size={13} /> External API Key
        </button>
      </div>

      {mode === 'local' ? (
        <div className="form-field">
          <label className="cell-label">Installed Ollama model</label>
          <select
            className="form-input"
            value={selectedModel}
            onChange={(e) => onSelectModel(e.target.value)}
          >
            {ollamaModels.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </div>
      ) : (
        <>
          <div className="form-field">
            <label className="cell-label">OpenAI-compatible Base URL (HTTPS)</label>
            <input className="form-input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
          </div>
          <div className="form-field">
            <label className="cell-label">Model name</label>
            <input className="form-input" value={apiModel} onChange={(e) => setApiModel(e.target.value)} />
          </div>
          <div className="form-field">
            <label className="cell-label">API Key {masked ? `(saved: ${masked})` : ''}</label>
            <input
              type="password"
              className="form-input"
              placeholder="sk-... (stored in RAM only)"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
          </div>
        </>
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save(false)}>
          Save Brain Mode
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void testAsk()}>
          Test Central Brain
        </button>
        {masked && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void save(true)}>
            Clear API Key
          </button>
        )}
      </div>
      {status && <div className="section-meta">{status}</div>}
      {testReply && <div className="empty-state" style={{ color: 'var(--text-primary)' }}>{testReply}</div>}
    </div>
  );
}

export function EmotionPanel({
  selectedModel,
  onUsePrompt,
}: {
  selectedModel: string;
  onUsePrompt: (prompt: string) => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{
    mood: string;
    tone: string;
    empathy_note: string;
    suggestion: string;
    prompt_starter: string;
    source: string;
  } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try {
      const out = await vinceApi.suggestEmotion(text.trim(), selectedModel || null);
      setRes(out);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="section-meta">
        Talk with <strong>Biggychan</strong> — VINCE&rsquo;s adaptive companion. Share what&rsquo;s on your mind and get a grounded, supportive suggestion locally (no cloud upload).
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {['I feel overwhelmed with tasks', 'Stuck on a bug and frustrated', 'Energized and ready to build', 'Low energy today'].map((chip) => (
          <button key={chip} type="button" className="term-chip" onClick={() => setText(chip)}>
            {chip}
          </button>
        ))}
      </div>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <textarea
          className="form-textarea"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Talk to Biggychan..."
        />
        <button type="submit" className="btn btn-primary" disabled={busy || !text.trim()}>
          <HeartHandshake size={14} /> {busy ? 'Thinking...' : 'Ask Biggychan'}
        </button>
      </form>
      {res && (
        <div className="vt-ai-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
            <span className="badge ok">{res.mood}</span>
            <span className="badge cyan">{res.tone}</span>
          </div>
          <p style={{ margin: '6px 0', fontSize: 13 }}>{res.empathy_note}</p>
          <p style={{ margin: '6px 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
            <strong>Suggestion:</strong> {res.suggestion}
          </p>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 }}>
            <span className="section-meta">{res.source}</span>
            <button type="button" className="btn btn-primary" onClick={() => onUsePrompt(res.prompt_starter)}>
              <Sparkles size={12} /> Use starter
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function N8nPanel({ onRefresh }: { onRefresh: () => Promise<void> }) {
  const [url, setUrl] = useState('');
  const [status, setStatus] = useState('');
  const [wf, setWf] = useState('daily-briefing');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    vinceApi
      .getN8nConfig()
      .then((c) => {
        setUrl(c.webhook_url);
        setStatus(c.last_status);
      })
      .catch(() => {});
  }, []);

  async function saveUrl() {
    setBusy(true);
    setMsg(null);
    try {
      const c = await vinceApi.saveN8nConfig(url.trim());
      setStatus(c.last_status);
      setMsg('n8n webhook saved. Triggers always pause for on-demand permission approval.');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Invalid n8n webhook URL.');
    } finally {
      setBusy(false);
    }
  }

  async function trigger() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await vinceApi.triggerN8n(wf.trim() || 'vince-workflow');
      setMsg(`Queued "${res.workflow}" in Approvals (${res.status}). Approve to fire webhook.`);
      await onRefresh();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Trigger failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="section-meta">
        Connect your self-hosted <strong>n8n</strong> (e.g. <code>http://127.0.0.1:5678/webhook/vince</code>) or an HTTPS webhook. Every trigger pauses behind VINCE&rsquo;s permission firewall before firing.
      </div>
      <div className="form-field">
        <label className="cell-label">n8n Webhook URL</label>
        <input
          className="form-input"
          placeholder="http://127.0.0.1:5678/webhook/vince"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="btn" disabled={busy} onClick={() => void saveUrl()}>
          Save Webhook
        </button>
        <span className="section-meta" style={{ alignSelf: 'center' }}>{status || 'Not configured'}</span>
      </div>
      <div className="form-field" style={{ marginTop: 6 }}>
        <label className="cell-label">Workflow name to trigger</label>
        <div style={{ display: 'flex', gap: 8 }}>
          <input className="form-input" style={{ flex: 1 }} value={wf} onChange={(e) => setWf(e.target.value)} />
          <button type="button" className="btn btn-primary" disabled={busy || !url.trim()} onClick={() => void trigger()}>
            <Play size={12} /> <Workflow size={12} /> Queue Trigger
          </button>
        </div>
      </div>
      {msg && <div className="empty-state" style={{ color: 'var(--text-primary)' }}>{msg}</div>}
    </div>
  );
}
