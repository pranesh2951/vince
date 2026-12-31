import type { TimelineEvent } from '../types/vince';

interface ActivityTimelineProps {
  events: TimelineEvent[];
  emptyMessage?: string;
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--:--';
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function ActivityTimeline({ events, emptyMessage }: ActivityTimelineProps) {
  return (
    <section className="section-block" aria-label="Intelligence activity timeline">
      <div className="section-head">
        <h2 className="section-title">Activity timeline</h2>
        <span className="section-meta">{events.length} event{events.length === 1 ? '' : 's'}</span>
      </div>
      {events.length === 0 ? (
        <div className="empty-state">
          {emptyMessage ?? 'No task events recorded yet. Submit a command below to trace intent classification, planning, model selection, approvals, and verification.'}
        </div>
      ) : (
        <div className="timeline">
          {events.map((ev) => (
            <div key={ev.id} className="timeline-item">
              <span className={`tl-dot ${ev.level}`} aria-hidden="true" />
              <span className="tl-time">{fmtTime(ev.timestamp)}</span>
              <div>
                <div className="tl-stage">{ev.stage}</div>
                <div className="tl-summary">{ev.summary}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
