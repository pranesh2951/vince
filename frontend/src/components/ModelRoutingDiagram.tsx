import type { SystemHealth } from '../types/vince';

interface ModelRoutingDiagramProps {
  connected: boolean;
  health: SystemHealth | null;
  selectedModel: string;
  lastLatencyMs: number | null;
}

export function ModelRoutingDiagram({
  connected,
  health,
  selectedModel,
  lastLatencyMs,
}: ModelRoutingDiagramProps) {
  const nodes = [
    { label: 'Input', sub: 'Text / Voice / Img', active: connected },
    { label: 'Security', sub: 'CSRF + Allowlist', active: connected },
    { label: 'RAG Store', sub: 'SQLite Fenced', active: Boolean(health?.database_ok) },
    {
      label: selectedModel || 'Ollama',
      sub: lastLatencyMs !== null ? `${lastLatencyMs} ms last` : health?.ollama_online ? 'Local ready' : 'Offline',
      active: Boolean(health?.ollama_online),
    },
  ];

  return (
    <section className="section-block routing-strip" aria-label="Model routing pipeline">
      <div className="section-head" style={{ marginBottom: 10 }}>
        <h2 className="section-title">Execution pipeline</h2>
        <span className="section-meta">
          {health?.ollama_online ? 'Local-first · $0 cloud' : 'Awaiting runtime'}
        </span>
      </div>
      <div className="route-flow">
        {nodes.map((n, i) => (
          <div key={n.label} className="route-step-wrap">
            <div className={`route-node${n.active ? ' active' : ''}`}>
              <div className="route-label">{n.label}</div>
              <div className="route-sub">{n.sub}</div>
            </div>
            {i < nodes.length - 1 && (
              <span className={`route-connector${n.active ? ' active' : ''}`} aria-hidden="true" />
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
