import { useState } from 'react';
import {
  Activity,
  BookOpen,
  Code2,
  Cpu,
  Database,
  Globe,
  Mic,
  MoreHorizontal,
  Orbit,
  Settings,
  Workflow,
  X,
} from 'lucide-react';
import type { NavId } from '../types/vince';

export const NAV_ITEMS: Array<{ id: NavId; label: string; icon: typeof Orbit }> = [
  { id: 'overview', label: 'Overview', icon: Orbit },
  { id: 'intelligence', label: 'Intelligence', icon: Activity },
  { id: 'voice', label: 'Voice', icon: Mic },
  { id: 'research', label: 'Research', icon: Globe },
  { id: 'developer', label: 'Developer', icon: Code2 },
  { id: 'learning', label: 'Learning', icon: BookOpen },
  { id: 'memory', label: 'Memory', icon: Database },
  { id: 'automation', label: 'Automation', icon: Workflow },
  { id: 'system', label: 'System', icon: Cpu },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const MOBILE_PRIMARY_IDS: NavId[] = ['overview', 'intelligence', 'voice', 'memory'];

interface NavRailProps {
  active: NavId;
  onSelect: (id: NavId) => void;
  pendingApprovals: number;
  connected: boolean;
}

export function NavRail({ active, onSelect, pendingApprovals, connected }: NavRailProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const mobileMoreItems = NAV_ITEMS.filter((i) => !MOBILE_PRIMARY_IDS.includes(i.id));
  const moreIsActive = mobileMoreItems.some((i) => i.id === active);

  return (
    <>
      <nav className="nav-rail" aria-label="Primary navigation">
        {NAV_ITEMS.slice(0, 8).map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`nav-item${isActive ? ' active' : ''}`}
              onClick={() => onSelect(item.id)}
              aria-current={isActive ? 'page' : undefined}
            >
              <Icon size={16} strokeWidth={1.75} />
              <span style={{ flex: 1 }}>{item.label}</span>
              {item.id === 'automation' && pendingApprovals > 0 && (
                <span className="badge warn">{pendingApprovals}</span>
              )}
            </button>
          );
        })}
        <div className="nav-divider" />
        {NAV_ITEMS.slice(8).map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`nav-item${isActive ? ' active' : ''}`}
              onClick={() => onSelect(item.id)}
              aria-current={isActive ? 'page' : undefined}
            >
              <Icon size={16} strokeWidth={1.75} />
              <span>{item.label}</span>
            </button>
          );
        })}
        <div className="nav-foot">
          <div>Core: {connected ? 'Connected' : 'Offline'}</div>
          <div>Policy: Explicit allowlist</div>
        </div>
      </nav>

      {/* REL-02: Expose all 10 views on <= 900px via 4 primary tabs + More sheet */}
      <nav className="mobile-nav" aria-label="Mobile navigation">
        {NAV_ITEMS.filter((i) => MOBILE_PRIMARY_IDS.includes(i.id)).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              className={`mobile-nav-btn${active === item.id ? ' active' : ''}`}
              onClick={() => {
                setMoreOpen(false);
                onSelect(item.id);
              }}
            >
              <Icon size={17} strokeWidth={1.75} />
              <span>{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          className={`mobile-nav-btn${moreOpen || moreIsActive ? ' active' : ''}`}
          aria-expanded={moreOpen}
          aria-label="More views"
          onClick={() => setMoreOpen((v) => !v)}
        >
          {moreOpen ? <X size={17} strokeWidth={1.75} /> : <MoreHorizontal size={17} strokeWidth={1.75} />}
          <span>More{pendingApprovals > 0 ? ` (${pendingApprovals})` : ''}</span>
        </button>
      </nav>

      {moreOpen && (
        <div className="mobile-more-sheet" role="dialog" aria-label="Additional navigation views">
          {mobileMoreItems.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`mobile-more-item${isActive ? ' active' : ''}`}
                onClick={() => {
                  onSelect(item.id);
                  setMoreOpen(false);
                }}
              >
                <Icon size={16} strokeWidth={1.75} />
                <span style={{ flex: 1, textAlign: 'left' }}>{item.label}</span>
                {item.id === 'automation' && pendingApprovals > 0 && (
                  <span className="badge warn">{pendingApprovals}</span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
