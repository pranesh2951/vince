import type { SystemHealth } from '../types/vince';

interface TelemetryStripProps {
  health: SystemHealth | null;
}

export function TelemetryStrip({ health }: TelemetryStripProps) {
  const cpuPct = health?.cpu_usage_pct ?? null;
  const ramPct =
    health?.ram_used_mb != null && health?.ram_total_mb
      ? Math.round((health.ram_used_mb / health.ram_total_mb) * 100)
      : null;
  const diskPct =
    health?.disk_free_gb != null && health?.disk_total_gb
      ? Math.round(((health.disk_total_gb - health.disk_free_gb) / health.disk_total_gb) * 100)
      : null;

  return (
    <div className="telemetry-strip" aria-label="Live system telemetry">
      <div className="metric-row">
        <div className="cell-label">CPU utilization</div>
        <div className="cell-value">{cpuPct !== null ? `${cpuPct.toFixed(1)}%` : 'Unavailable'}</div>
        <div className="metric-bar-track">
          <div className="metric-bar-fill" style={{ width: `${Math.min(100, cpuPct ?? 0)}%` }} />
        </div>
      </div>

      <div className="metric-row">
        <div className="cell-label">Host memory</div>
        <div className="cell-value">
          {health?.ram_used_mb != null && health?.ram_total_mb != null
            ? `${(health.ram_used_mb / 1024).toFixed(1)} / ${(health.ram_total_mb / 1024).toFixed(1)} GB`
            : 'Unavailable'}
        </div>
        <div className="metric-bar-track">
          <div className="metric-bar-fill cyan" style={{ width: `${Math.min(100, ramPct ?? 0)}%` }} />
        </div>
      </div>

      <div className="metric-row">
        <div className="cell-label">Storage free (C:)</div>
        <div className="cell-value">
          {health?.disk_free_gb != null ? `${health.disk_free_gb.toFixed(1)} GB free` : 'Unavailable'}
        </div>
        <div className="metric-bar-track">
          <div className="metric-bar-fill" style={{ width: `${Math.min(100, diskPct ?? 0)}%` }} />
        </div>
      </div>

      <div className="metric-row">
        <div className="cell-label">Local inference</div>
        <div className="cell-value">
          {health ? (health.ollama_online ? `${health.models.length} models ready` : 'Ollama offline') : 'Offline'}
        </div>
        <div className="metric-bar-track">
          <div
            className="metric-bar-fill cyan"
            style={{ width: health?.ollama_online ? '100%' : '0%' }}
          />
        </div>
      </div>
    </div>
  );
}
