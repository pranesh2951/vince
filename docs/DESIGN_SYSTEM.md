# VINCE — Visual Identity & Design System (Phase 1)

Direction: **Cinematic intelligence + editorial precision + technical restraint.**

## Color Tokens

| Token | Hex / Value | Role |
|---|---|---|
| `--bg-void` | `#070A0D` | Root application canvas |
| `--bg-surface` | `#0C1116` | Navigation rail, top status bar, primary workspace frame |
| `--bg-elevated` | `#111820` | Interactive rows, command composer, inspector panels |
| `--bg-hover` | `#17212B` | Subtle interactive hover surface |
| `--border-hairline` | `rgba(148, 163, 184, 0.13)` | Crisp 1px structural rules |
| `--border-strong` | `rgba(148, 163, 184, 0.24)` | Active panel focus & inputs |
| `--accent-emerald` | `#10B981` | Primary operational state, verified completions, core ring |
| `--accent-emerald-dim` | `rgba(16, 185, 129, 0.14)` | Selected rail state, verified chips |
| `--accent-cyan` | `#22D3EE` | Secondary routing signal, active data flow, model link |
| `--accent-cyan-dim` | `rgba(34, 211, 238, 0.12)` | Routing badges, waveform highlight |
| `--accent-amber` | `#F59E0B` | Approval required, warning, degraded state |
| `--accent-rose` | `#F43F5E` | Failed, blocked, security denial, cancel |
| `--text-primary` | `#EEF2F6` | Primary headings and body |
| `--text-secondary` | `#96A4B4` | Supporting prose, metadata |
| `--text-muted` | `#637384` | Timestamps, inactive labels |

## Typography

- **Display & Interface Sans:** `'Space Grotesk'`, `'IBM Plex Sans'`, system-ui, sans-serif
- **Body Sans:** `'IBM Plex Sans'`, system-ui, sans-serif
- **Technical Monospace:** `'JetBrains Mono'`, ui-monospace, monospace
- Line lengths under 80 characters for prose; sentence-case labels (no tracked ALL-CAPS eyebrow clutter, no emoji icons).

## Layout Architecture

### Desktop (>= 1024px)
- Fixed slim **Navigation Rail** (`216px`): Overview, Intelligence, Voice, Research, Developer, Learning, Memory, Automation, System, Settings.
- Slim **Top Operational Bar** (`48px`): Brand mark, live backend status, active model route, pending approval badge, connection indicator.
- **Main Workspace** (fluid): View-specific canvas. On **Overview**, opens with the signature **VINCE Intelligence Core** SVG visualization grounded in real state, paired with the **Live Execution Timeline** and **Model Routing Strip**.
- **Contextual Control Panel** (`300px`, collapsible): Active tasks, approvals queue, connected capabilities, memory references, errors.
- **Persistent Command Dock**: Text input, push-to-talk (honest capability state), file/image/doc attachment validation, model route selector, Submit / Cancel controls.

### Android / Narrow Layout Strategy (< 900px)
- Navigation rail collapses into a clean bottom bar showing 5 primary destinations (`Overview`, `Intelligence`, `Voice`, `Memory`, `System`) + `More` drawer for the remaining views.
- Contextual control panel converts into a toggleable slide-over drawer.
- Same shared React + TypeScript + design token bundle ready for Capacitor packaging (zero duplicated intelligence engine).

## Honesty & State Grounding Policy

Every status indicator, chart, list, and metric originates from the Rust backend (`/api/*`) or direct client inspection.
If the backend is offline or a subsystem is not yet built, the interface explicitly shows **`Offline`**, **`Not connected`**, or **`Not implemented`** — never synthetic percentages or fake telemetry.
