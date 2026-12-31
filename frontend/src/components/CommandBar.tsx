import { Paperclip, Send, Square, Mic } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { ModelInfo } from '../types/vince';

interface CommandBarProps {
  connected: boolean;
  models: ModelInfo[];
  selectedModel: string;
  onSelectModel: (model: string) => void;
  onSubmit: (prompt: string, attachments: string[]) => Promise<void>;
  hasRunningTask: boolean;
  onCancelLatest: () => void;
  onVoiceClick: () => void;
  draftText?: string;
  onDraftConsumed?: () => void;
}

const ALLOWED_EXTS = ['.txt', '.md', '.pdf', '.png', '.jpg', '.jpeg', '.csv', '.json', '.rs', '.ts', '.py'];
const MAX_BYTES = 10 * 1024 * 1024;

export function CommandBar({
  connected,
  models,
  selectedModel,
  onSelectModel,
  onSubmit,
  hasRunningTask,
  onCancelLatest,
  onVoiceClick,
  draftText,
  onDraftConsumed,
}: CommandBarProps) {
  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState<string[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (draftText && draftText.trim()) {
      setPrompt(draftText);
      onDraftConsumed?.();
    }
  }, [draftText, onDraftConsumed]);

  async function handleForm(e: FormEvent) {
    e.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || busy || !connected) return;
    setBusy(true);
    setNote(null);
    try {
      await onSubmit(trimmed, attachments);
      setPrompt('');
      setAttachments([]);
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const ext = '.' + (file.name.split('.').pop() ?? '').toLowerCase();
    if (!ALLOWED_EXTS.includes(ext)) {
      setNote(`Blocked file type "${ext}". Allowed: ${ALLOWED_EXTS.join(', ')}`);
      e.target.value = '';
      return;
    }
    if (file.size > MAX_BYTES) {
      setNote('File exceeds 10 MB safety limit.');
      e.target.value = '';
      return;
    }
    setAttachments((prev) => [...prev, file.name]);
    setNote(`Attached metadata only (not uploaded externally): ${file.name}`);
    e.target.value = '';
  }

  return (
    <div className="command-dock">
      <form className="command-form" onSubmit={handleForm}>
        <input
          ref={fileRef}
          type="file"
          hidden
          onChange={handleFileChange}
          aria-label="Attach validated file"
        />
        <button
          type="button"
          className="btn btn-icon"
          title="Attach file or image (validated, 10 MB max)"
          onClick={() => fileRef.current?.click()}
        >
          <Paperclip size={16} />
        </button>
        <button
          type="button"
          className="btn btn-icon"
          title="Push-to-talk (opens Voice workspace)"
          onClick={onVoiceClick}
        >
          <Mic size={16} />
        </button>
        <input
          className="command-input"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={
            connected
              ? 'Instruct VINCE (e.g., "Summarize system status", "Delete temp cache" triggers approval gate)...'
              : 'Backend offline — start vince-core on 127.0.0.1:8787 to run tasks...'
          }
          disabled={!connected || busy}
        />
        <select
          className="model-select"
          aria-label="Model route"
          value={selectedModel}
          onChange={(e) => onSelectModel(e.target.value)}
          disabled={!models.length}
        >
          {models.length === 0 ? (
            <option value="">No models</option>
          ) : (
            models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id} {m.local ? '(local)' : '(cloud)'}
              </option>
            ))
          )}
        </select>
        {hasRunningTask ? (
          <button type="button" className="btn btn-danger" onClick={onCancelLatest}>
            <Square size={13} />
            Cancel
          </button>
        ) : (
          <button type="submit" className="btn btn-primary" disabled={!connected || !prompt.trim() || busy}>
            <Send size={13} />
            Submit
          </button>
        )}
      </form>
      <div className="command-hints">
        <span>
          {note ??
            (attachments.length > 0
              ? `Attached: ${attachments.join(', ')}`
              : 'Local-first routing · Private files stay on device unless explicitly approved')}
        </span>
        <span>Enter to submit</span>
      </div>
    </div>
  );
}
