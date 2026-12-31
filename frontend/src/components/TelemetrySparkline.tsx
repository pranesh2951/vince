interface TelemetrySparklineProps {
  cpuSamples: number[];
  ramSamples: number[];
}

function buildPolyline(samples: number[], w: number, h: number): string {
  if (samples.length === 0) return '';
  if (samples.length === 1) {
    const y = h - (Math.min(100, Math.max(0, samples[0])) / 100) * (h - 6) - 3;
    return `0,${y} ${w},${y}`;
  }
  const step = w / (samples.length - 1);
  return samples
    .map((v, i) => {
      const clamped = Math.min(100, Math.max(0, v));
      const y = h - (clamped / 100) * (h - 6) - 3;
      return `${(i * step).toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export function TelemetrySparkline({ cpuSamples, ramSamples }: TelemetrySparklineProps) {
  const w = 320;
  const h = 44;
  const cpuLatest = cpuSamples.length ? cpuSamples[cpuSamples.length - 1] : null;
  const ramLatest = ramSamples.length ? ramSamples[ramSamples.length - 1] : null;

  return (
    <div className="sparkline-grid" aria-label="Real-time host telemetry history">
      <div className="spark-card">
        <div className="spark-head">
          <span className="cell-label">CPU history ({cpuSamples.length} samples)</span>
          <span className="spark-val">{cpuLatest !== null ? `${cpuLatest.toFixed(1)}%` : '--'}</span>
        </div>
        <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} preserveAspectRatio="none">
          <line x1="0" y1={h - 1} x2={w} y2={h - 1} stroke="rgba(148,163,184,0.14)" strokeWidth="1" />
          <line x1="0" y1={h / 2} x2={w} y2={h / 2} stroke="rgba(148,163,184,0.08)" strokeWidth="1" strokeDasharray="3 4" />
          {cpuSamples.length > 0 && (
            <polyline
              fill="none"
              stroke="#10B981"
              strokeWidth="1.6"
              points={buildPolyline(cpuSamples, w, h)}
            />
          )}
        </svg>
      </div>

      <div className="spark-card">
        <div className="spark-head">
          <span className="cell-label">RAM history ({ramSamples.length} samples)</span>
          <span className="spark-val cyan">{ramLatest !== null ? `${ramLatest.toFixed(1)}%` : '--'}</span>
        </div>
        <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} preserveAspectRatio="none">
          <line x1="0" y1={h - 1} x2={w} y2={h - 1} stroke="rgba(148,163,184,0.14)" strokeWidth="1" />
          <line x1="0" y1={h / 2} x2={w} y2={h / 2} stroke="rgba(148,163,184,0.08)" strokeWidth="1" strokeDasharray="3 4" />
          {ramSamples.length > 0 && (
            <polyline
              fill="none"
              stroke="#22D3EE"
              strokeWidth="1.6"
              points={buildPolyline(ramSamples, w, h)}
            />
          )}
        </svg>
      </div>
    </div>
  );
}
