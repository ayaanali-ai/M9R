import { Space_Grotesk, JetBrains_Mono } from "next/font/google";

/**
 * /design/watchfloor — PURE DEFENSE dual-mode reference (Phase 1).
 * ----------------------------------------------------------------------------
 * Static, no auth, mock data. Day (warm bone) is default; Night Watch toggles.
 * Every state + the motion samples (terminal live-line, stamp, ceremony) live
 * here. The kit is extracted from this screen once approved. See DESIGN.md.
 */

const display = Space_Grotesk({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--bs-display" });
const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500", "700"], variable: "--bs-mono" });

const CSS = `
.bs[data-mode="day"] {
  --bs-bg: #f2efe8;
  --bs-p1: #ece8df;
  --bs-p2: #e6e1d6;
  --bs-p3: #ddd7c9;
  --bs-line: #d8d4c9;
  --bs-line-2: #c2bcae;
  --bs-t1: #16181a;
  --bs-t2: #4c5157;
  --bs-t3: #8d9096;
  --bs-signal: #9a6b00;
  --bs-signal-soft: rgba(154, 107, 0, 0.09);
  --bs-green: #1f7a4d;
  --bs-red: #b3261e;
  --bs-invert: #16181a;
  --bs-invert-t: #f2efe8;
}
.bs[data-mode="night"] {
  --bs-bg: #050607;
  --bs-p1: #0a0c0e;
  --bs-p2: #0f1114;
  --bs-p3: #14171b;
  --bs-line: #1b1f24;
  --bs-line-2: #262b31;
  --bs-t1: #e9ebed;
  --bs-t2: #9ba1a8;
  --bs-t3: #5d646c;
  --bs-signal: #ffb224;
  --bs-signal-soft: rgba(255, 178, 36, 0.08);
  --bs-green: #3fcf8e;
  --bs-red: #e5484d;
  --bs-invert: #e9ebed;
  --bs-invert-t: #0a0c0e;
}
.bs {
  background: var(--bs-bg); color: var(--bs-t1);
  font-family: var(--font-geist-sans), sans-serif;
  min-height: 100vh; font-size: 13px; line-height: 1.5;
  transition: background 160ms ease, color 160ms ease;
}
.bs *, .bs *::before, .bs *::after { box-sizing: border-box; }
.bs a { color: inherit; text-decoration: none; }
.bs-display { font-family: var(--bs-display), var(--font-display), sans-serif; }
.bs-mono { font-family: var(--bs-mono), var(--font-geist-mono), monospace; }
.bs-micro { font-family: var(--bs-mono), monospace; font-size: 10px; font-weight: 500; letter-spacing: 0.18em; text-transform: uppercase; color: var(--bs-t3); }
.bs-num { font-variant-numeric: tabular-nums; }

.bs-frame { display: grid; grid-template-columns: 232px minmax(0, 1fr); min-height: 100vh; }
.bs-nav { border-right: 1px solid var(--bs-line); background: var(--bs-p1); display: flex; flex-direction: column; }
.bs-brand { display: flex; align-items: center; gap: 10px; padding: 16px 16px 14px; border-bottom: 1px solid var(--bs-line); }
.bs-brand-seal { width: 22px; height: 22px; border: 1.5px solid var(--bs-t1); border-radius: 50%; display: grid; place-items: center; font-size: 9px; font-weight: 700; }
.bs-brand-name { font-family: var(--bs-display), sans-serif; font-weight: 700; font-size: 14px; letter-spacing: 0.02em; }
.bs-nav-group { padding: 14px 8px 4px; }
.bs-nav-item { display: flex; align-items: center; gap: 9px; padding: 6px 9px; margin: 1px 0; border-radius: 3px; font-size: 12.5px; color: var(--bs-t2); cursor: pointer; }
.bs-nav-item:hover { background: var(--bs-p2); color: var(--bs-t1); }
.bs-nav-item[data-active="true"] { background: var(--bs-p3); color: var(--bs-t1); }
.bs-nav-item .bs-count { margin-left: auto; }
.bs-agent-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--bs-t3); margin-left: auto; }
.bs-agent-dot[data-live="true"] { background: var(--bs-green); box-shadow: 0 0 6px color-mix(in srgb, var(--bs-green) 60%, transparent); }
.bs-nav-foot { margin-top: auto; border-top: 1px solid var(--bs-line); padding: 12px 16px; font-size: 11px; color: var(--bs-t3); }

.bs-topline { display: flex; align-items: center; gap: 18px; height: 46px; padding: 0 20px; border-bottom: 1px solid var(--bs-line); background: var(--bs-p1); }
.bs-topline-title { font-family: var(--bs-display), sans-serif; font-weight: 700; font-size: 15px; letter-spacing: 0.01em; }
.bs-topline-stats { display: flex; gap: 18px; margin-left: 8px; }
.bs-stat { display: flex; align-items: baseline; gap: 6px; }
.bs-stat b { font-family: var(--bs-mono), monospace; font-size: 13px; font-weight: 700; color: var(--bs-t1); }
.bs-stat span { font-size: 10px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--bs-t3); font-family: var(--bs-mono), monospace; }
.bs-topline-right { margin-left: auto; display: flex; align-items: center; gap: 10px; }

.bs-decisions {
  display: inline-flex; align-items: center; gap: 8px;
  border: 1px solid color-mix(in srgb, var(--bs-signal) 55%, transparent); border-radius: 3px;
  background: var(--bs-signal-soft); padding: 6px 12px;
  font-family: var(--bs-mono), monospace; font-size: 11px; font-weight: 700;
  letter-spacing: 0.08em; text-transform: uppercase; color: var(--bs-signal); cursor: pointer;
  transition: background 120ms ease;
}
.bs-decisions:hover { background: color-mix(in srgb, var(--bs-signal) 16%, transparent); }
.bs-btn {
  display: inline-flex; align-items: center; gap: 7px;
  border: 1px solid var(--bs-line-2); border-radius: 3px; background: transparent; color: var(--bs-t2);
  padding: 6px 11px; font-size: 12px; font-weight: 500; cursor: pointer;
  transition: color 120ms ease, border-color 120ms ease;
}
.bs-btn:hover { color: var(--bs-t1); border-color: var(--bs-t3); }
.bs-btn--primary { background: var(--bs-invert); color: var(--bs-invert-t); border-color: var(--bs-invert); font-weight: 600; }
.bs-count { font-family: var(--bs-mono), monospace; font-size: 10px; font-weight: 700; color: var(--bs-t3); background: var(--bs-p3); padding: 1px 6px; border-radius: 2px; }
.bs-count[data-hot="true"] { color: var(--bs-signal); background: var(--bs-signal-soft); }

.bs-main { min-width: 0; }
.bs-content { padding: 0 20px 40px; max-width: 1480px; }
.bs-sect { display: flex; align-items: baseline; gap: 12px; border-bottom: 1px solid var(--bs-line); padding: 22px 0 8px; }
.bs-sect-right { margin-left: auto; display: flex; gap: 8px; align-items: center; }

.bs-floor { display: grid; grid-template-columns: minmax(0, 1fr) 400px; border-bottom: 1px solid var(--bs-line); }
.bs-floor-left { border-right: 1px solid var(--bs-line); padding-right: 20px; }
.bs-floor-right { padding-left: 20px; }

.bs-bay { padding: 14px 0 10px; border-bottom: 1px solid var(--bs-line); }
.bs-bay:last-child { border-bottom: 0; }
.bs-bay-head { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
.bs-bay-head .bs-micro[data-hot="true"] { color: var(--bs-signal); }
.bs-strip {
  position: relative; display: grid; grid-template-columns: 20px minmax(0, 1fr) auto auto; gap: 12px; align-items: center;
  width: 100%; padding: 7px 10px; background: transparent; border: 0; text-align: left; color: inherit; cursor: pointer; font: inherit;
  transition: background 120ms ease;
}
.bs-strip:hover { background: var(--bs-p1); }
.bs-strip + .bs-strip { border-top: 1px solid var(--bs-line); }
.bs-strip-task { font-size: 13px; font-weight: 500; color: var(--bs-t1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bs-strip-meta { font-family: var(--bs-mono), monospace; font-size: 10.5px; color: var(--bs-t3); white-space: nowrap; }
.bs-strip-state { font-family: var(--bs-mono), monospace; font-size: 10px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--bs-t2); white-space: nowrap; }
.bs-strip-state[data-tone="live"] { color: var(--bs-green); }
.bs-strip-state[data-tone="hot"] { color: var(--bs-signal); }
.bs-strip-state[data-tone="dead"] { color: var(--bs-red); }

.bs-tick[data-selected="true"]::before, .bs-tick[data-selected="true"]::after { content: ""; position: absolute; width: 7px; height: 7px; pointer-events: none; }
.bs-tick[data-selected="true"]::before { top: 2px; left: 2px; border-top: 1.5px solid var(--bs-t1); border-left: 1.5px solid var(--bs-t1); }
.bs-tick[data-selected="true"]::after { bottom: 2px; right: 2px; border-bottom: 1.5px solid var(--bs-t1); border-right: 1.5px solid var(--bs-t1); }
.bs-tick[data-selected="true"] { background: var(--bs-p1); }

.bs-agentmark { width: 18px; height: 18px; border: 1px solid var(--bs-line-2); border-radius: 2px; display: grid; place-items: center; font-size: 9px; color: var(--bs-t2); font-family: var(--bs-mono), monospace; }
.bs-pulse { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--bs-green); margin-right: 7px; animation: bs-pulse 2.2s ease-in-out infinite; }
@keyframes bs-pulse { 0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--bs-green) 50%, transparent); } 50% { box-shadow: 0 0 0 5px transparent; } }

.bs-detail { padding: 18px 0 20px; }
.bs-detail-top { display: flex; align-items: flex-start; gap: 14px; }
.bs-state { font-family: var(--bs-display), sans-serif; font-size: 34px; font-weight: 700; letter-spacing: -0.02em; line-height: 1; }
.bs-state[data-tone="live"] { color: var(--bs-green); }
.bs-state[data-tone="hot"] { color: var(--bs-signal); }
.bs-state[data-tone="idle"] { color: var(--bs-t2); }
.bs-detail-id { font-family: var(--bs-mono), monospace; font-size: 11px; color: var(--bs-t3); margin-top: 8px; }
.bs-rail { display: flex; margin-top: 16px; border-top: 1px solid var(--bs-line); border-bottom: 1px solid var(--bs-line); }
.bs-rail-stage { flex: 1; padding: 8px 0 9px; text-align: center; position: relative; }
.bs-rail-stage + .bs-rail-stage { border-left: 1px solid var(--bs-line); }
.bs-rail-stage[data-done="true"] .bs-micro { color: var(--bs-t2); }
.bs-rail-stage[data-now="true"] { background: var(--bs-p2); }
.bs-rail-stage[data-now="true"] .bs-micro { color: var(--bs-t1); }
.bs-rail-stage[data-now="true"]::after { content: ""; position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; background: var(--bs-t1); }
.bs-detail-body { display: flex; gap: 16px; align-items: center; margin-top: 14px; }
.bs-detail-body p { margin: 0; color: var(--bs-t2); max-width: 46ch; }

/* Terminal live-line — the Claude Code / Codex voice. */
.bs-term {
  display: flex; align-items: center; gap: 9px;
  border: 1px solid var(--bs-line); background: var(--bs-p1);
  padding: 8px 12px; margin-top: 14px;
  font-family: var(--bs-mono), monospace; font-size: 11.5px; color: var(--bs-t2);
}
.bs-term-spin { color: var(--bs-green); animation: bs-spin-frames 0.9s steps(10) infinite; width: 1ch; overflow: hidden; white-space: nowrap; display: inline-block; }
.bs-term-spin::before { content: "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"; display: inline-block; animation: bs-spin-slide 0.9s steps(10) infinite; }
@keyframes bs-spin-slide { to { transform: translateX(-10ch); } }
.bs-term-cursor { display: inline-block; width: 7px; height: 13px; background: var(--bs-t2); margin-left: 2px; vertical-align: -2px; animation: bs-blink 1.1s steps(1) infinite; }
@keyframes bs-blink { 50% { opacity: 0; } }

.bs-doc { padding: 18px 0; }
.bs-doc-head { display: flex; justify-content: space-between; align-items: flex-start; }
.bs-doc-title { font-family: var(--bs-display), sans-serif; font-size: 17px; font-weight: 700; }
.bs-doc-custody { font-family: var(--bs-mono), monospace; font-size: 10.5px; color: var(--bs-t3); letter-spacing: 0.06em; border-top: 1px solid var(--bs-line); border-bottom: 1px solid var(--bs-line); padding: 6px 0; margin-top: 10px; }
.bs-doc-row { display: grid; grid-template-columns: 104px minmax(0, 1fr); gap: 12px; padding: 7px 0; border-bottom: 1px solid var(--bs-line); }
.bs-doc-row:last-of-type { border-bottom: 0; }
.bs-doc-row dt { font-family: var(--bs-mono), monospace; font-size: 9.5px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--bs-t3); padding-top: 2px; }
.bs-doc-row dd { margin: 0; font-size: 12.5px; color: var(--bs-t1); }
.bs-doc-row dd[data-quiet="true"] { color: var(--bs-t3); }
.bs-doc-row dd[data-good="true"] { color: var(--bs-green); }
.bs-stamp {
  font-family: var(--font-stencil), var(--bs-mono), monospace; font-size: 12px; letter-spacing: 0.16em; text-transform: uppercase;
  border: 2px solid var(--bs-t2); color: var(--bs-t2); padding: 4px 9px; border-radius: 2px; transform: rotate(2deg); display: inline-block;
}
.bs-stamp[data-tone="good"] { border-color: var(--bs-green); color: var(--bs-green); }
.bs-stamp[data-tone="hot"] { border-color: var(--bs-signal); color: var(--bs-signal); }
.bs-stamp[data-tone="dead"] { border-color: var(--bs-red); color: var(--bs-red); }
.bs-stamp[data-press="true"] { animation: bs-stamp-press 320ms cubic-bezier(0.2, 1.3, 0.4, 1); }
@keyframes bs-stamp-press { 0% { transform: rotate(2deg) scale(1.8); opacity: 0; } 60% { transform: rotate(2deg) scale(0.94); opacity: 1; } 100% { transform: rotate(2deg) scale(1); } }
.bs-doc-actions { display: flex; gap: 8px; margin-top: 14px; }
.bs-sign { flex: 1; border: 1px solid var(--bs-line-2); border-radius: 3px; background: transparent; font-family: var(--bs-mono), monospace; font-size: 10.5px; font-weight: 700; letter-spacing: 0.06em; padding: 8px 0; color: var(--bs-t2); text-transform: uppercase; cursor: pointer; transition: background 120ms ease, color 120ms ease; }
.bs-sign:hover { color: var(--bs-t1); border-color: var(--bs-t3); background: var(--bs-p2); }
.bs-doc-foot { display: flex; justify-content: space-between; margin-top: 14px; padding-top: 8px; border-top: 1px solid var(--bs-line); font-family: var(--bs-mono), monospace; font-size: 10px; color: var(--bs-t3); }

.bs-table { width: 100%; border-collapse: collapse; }
.bs-table th { font-family: var(--bs-mono), monospace; font-size: 9.5px; font-weight: 500; letter-spacing: 0.14em; text-transform: uppercase; color: var(--bs-t3); text-align: left; padding: 8px 10px 6px; border-bottom: 1px solid var(--bs-line-2); }
.bs-table td { padding: 8px 10px; border-bottom: 1px solid var(--bs-line); font-size: 12.5px; }
.bs-table tr:hover td { background: var(--bs-p1); }
.bs-table .bs-mono { font-size: 11px; color: var(--bs-t3); }
.bs-table td:first-child { font-weight: 500; }

/* Title block — the mil-spec device, measured. */
.bs-titleblock { display: grid; grid-template-columns: 1fr auto auto; border: 1px solid var(--bs-line-2); margin-top: 14px; }
.bs-titleblock > div { padding: 8px 12px; border-left: 1px solid var(--bs-line); }
.bs-titleblock > div:first-child { border-left: 0; }
.bs-titleblock .bs-micro { display: block; margin-bottom: 2px; }
.bs-titleblock b { font-family: var(--bs-mono), monospace; font-size: 12px; font-weight: 700; }

.bs-gallery { display: grid; grid-template-columns: 1fr 1fr; border-bottom: 1px solid var(--bs-line); }
.bs-gallery > div { padding: 18px 20px 22px 0; }
.bs-gallery > div + div { border-left: 1px solid var(--bs-line); padding-left: 20px; }
.bs-cmd { display: flex; align-items: center; justify-content: space-between; gap: 10px; border: 1px solid var(--bs-line-2); border-radius: 3px; background: var(--bs-p1); padding: 9px 12px; font-family: var(--bs-mono), monospace; font-size: 11.5px; color: var(--bs-t2); margin-top: 10px; }
.bs-step { display: flex; gap: 12px; padding: 9px 0; border-bottom: 1px solid var(--bs-line); }
.bs-step:last-of-type { border-bottom: 0; }
.bs-step-n { width: 20px; height: 20px; border: 1px solid var(--bs-line-2); border-radius: 50%; display: grid; place-items: center; font-family: var(--bs-mono), monospace; font-size: 9.5px; color: var(--bs-t3); flex: none; margin-top: 1px; }
.bs-step[data-done="true"] .bs-step-n { border-color: var(--bs-green); color: var(--bs-green); }
.bs-step[data-now="true"] .bs-step-n { border-color: var(--bs-signal); color: var(--bs-signal); }
.bs-step b { display: block; font-size: 12.5px; font-weight: 600; color: var(--bs-t1); }
.bs-step[data-pending="true"] b { color: var(--bs-t3); }
.bs-step p { margin: 1px 0 0; font-size: 11.5px; color: var(--bs-t3); }

@media (prefers-reduced-motion: reduce) {
  .bs-pulse, .bs-term-spin::before, .bs-term-cursor, .bs-stamp[data-press="true"] { animation: none; }
}
`;

const TOGGLE_JS = `
(function () {
  var btn = document.getElementById('bs-mode-toggle');
  var root = document.querySelector('.bs');
  if (!btn || !root) return;
  btn.addEventListener('click', function () {
    var next = root.getAttribute('data-mode') === 'day' ? 'night' : 'day';
    root.setAttribute('data-mode', next);
    btn.textContent = next === 'day' ? 'NIGHT WATCH' : 'DAY MODE';
  });
})();
`;

function AgentMark({ k }: { k: string }) {
  return <span className="bs-agentmark" aria-hidden>{k}</span>;
}

export default function DefenseReference() {
  return (
    <div className={`bs ${display.variable} ${mono.variable}`} data-mode="day">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="bs-frame">
        <nav className="bs-nav">
          <div className="bs-brand"><span className="bs-brand-seal">OL</span><span className="bs-brand-name">OATHLOCK</span></div>
          <div className="bs-nav-group">
            <div className="bs-micro" style={{ padding: "0 9px 6px" }}>Floor</div>
            <a className="bs-nav-item" data-active="true">The Watchfloor <span className="bs-count" data-hot="true">18</span></a>
          </div>
          <div className="bs-nav-group">
            <div className="bs-micro" style={{ padding: "0 9px 6px" }}>Agents</div>
            <a className="bs-nav-item"><AgentMark k="✳" /> Claude Code <span className="bs-agent-dot" data-live="true" /></a>
            <a className="bs-nav-item"><AgentMark k="◎" /> Codex <span className="bs-agent-dot" /></a>
            <a className="bs-nav-item"><AgentMark k="▣" /> Cursor <span className="bs-agent-dot" /></a>
          </div>
          <div className="bs-nav-group">
            <div className="bs-micro" style={{ padding: "0 9px 6px" }}>Registry</div>
            <a className="bs-nav-item">Rules <span className="bs-count">2</span></a>
            <a className="bs-nav-item">Projects</a>
            <a className="bs-nav-item">Settings</a>
            <a className="bs-nav-item">Help</a>
          </div>
          <div className="bs-nav-foot bs-mono">tysonali989@gmail.com</div>
        </nav>

        <div className="bs-main">
          <header className="bs-topline">
            <span className="bs-topline-title bs-display">THE WATCHFLOOR</span>
            <div className="bs-topline-stats">
              <span className="bs-stat"><b className="bs-num">2</b><span>agents</span></span>
              <span className="bs-stat"><b className="bs-num" style={{ color: "var(--bs-green)" }}>1</b><span>live</span></span>
              <span className="bs-stat"><b className="bs-num">247</b><span>recorded</span></span>
            </div>
            <div className="bs-topline-right">
              <button className="bs-btn bs-mono" id="bs-mode-toggle" type="button" style={{ fontSize: 10, letterSpacing: "0.12em" }}>NIGHT WATCH</button>
              <button className="bs-btn" type="button">⌘K</button>
              <button className="bs-decisions" type="button">Decisions · 18</button>
            </div>
          </header>

          <div className="bs-content">
            <div className="bs-sect"><span className="bs-micro">01 · Agent Activity</span></div>
            <div className="bs-floor">
              <div className="bs-floor-left">
                <div className="bs-bay">
                  <div className="bs-bay-head"><span className="bs-micro">Working · 1</span></div>
                  <button className="bs-strip bs-tick" data-selected="true" type="button">
                    <AgentMark k="✳" />
                    <span className="bs-strip-task"><span className="bs-pulse" />Fix the dashboard drawer focus trap</span>
                    <span className="bs-strip-meta">CLAUDE CODE · 00:14:32 · 03FF0B64</span>
                    <span className="bs-strip-state" data-tone="live">ACTIVE</span>
                  </button>
                </div>
                <div className="bs-bay">
                  <div className="bs-bay-head"><span className="bs-micro">Evidence · 1</span></div>
                  <button className="bs-strip" type="button">
                    <AgentMark k="◎" />
                    <span className="bs-strip-task">Add controlled-run evidence template</span>
                    <span className="bs-strip-meta">CODEX · 2H AGO · C5589E3E</span>
                    <span className="bs-strip-state">AWAITING EVIDENCE</span>
                  </button>
                </div>
                <div className="bs-bay">
                  <div className="bs-bay-head"><span className="bs-micro" data-hot="true">Decision · 3</span></div>
                  <button className="bs-strip" type="button">
                    <AgentMark k="✳" />
                    <span className="bs-strip-task">Verify live extraction recognizes lint output</span>
                    <span className="bs-strip-meta">CLAUDE CODE · 3D AGO · D167E74D</span>
                    <span className="bs-strip-state" data-tone="hot">REVIEW NEEDED</span>
                  </button>
                  <button className="bs-strip" type="button">
                    <AgentMark k="✳" />
                    <span className="bs-strip-task">Demo rehearsal: controlled-agent loop</span>
                    <span className="bs-strip-meta">CLAUDE CODE · 3D AGO · FA044D79</span>
                    <span className="bs-strip-state" data-tone="hot">EVIDENCE READY</span>
                  </button>
                  <button className="bs-strip" type="button">
                    <AgentMark k="◎" />
                    <span className="bs-strip-task">Connect RunLeak repo to OathLock</span>
                    <span className="bs-strip-meta">CODEX · 7D AGO · B4924A52</span>
                    <span className="bs-strip-state" data-tone="hot">REVIEW NEEDED</span>
                  </button>
                </div>

                <div className="bs-detail">
                  <div className="bs-detail-top">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="bs-state" data-tone="live">WORKING</div>
                      <div className="bs-detail-id">RUN-03FF0B64 · CLAUDE CODE · ELAPSED 00:14:32 · 2 RULES LOADED</div>
                    </div>
                    <button className="bs-btn" type="button">Open record →</button>
                  </div>
                  <div className="bs-rail">
                    <div className="bs-rail-stage" data-now="true"><span className="bs-micro">Working</span></div>
                    <div className="bs-rail-stage"><span className="bs-micro">Evidence</span></div>
                    <div className="bs-rail-stage"><span className="bs-micro">Approval</span></div>
                    <div className="bs-rail-stage"><span className="bs-micro">Record</span></div>
                  </div>
                  <div className="bs-term">
                    <span className="bs-term-spin" aria-hidden />
                    <span>phase: running verification — npm test<span className="bs-term-cursor" aria-hidden /></span>
                    <span style={{ marginLeft: "auto", color: "var(--bs-t3)" }}>inbox pulled 4m ago</span>
                  </div>
                  <div className="bs-detail-body">
                    <p>Agent is working inside a controlled run under 2 loaded rules.</p>
                    <button className="bs-btn bs-btn--primary" type="button" style={{ marginLeft: "auto", flex: "none" }}>Send instruction</button>
                  </div>
                </div>
              </div>

              <div className="bs-floor-right">
                <div className="bs-doc">
                  <div className="bs-doc-head">
                    <div>
                      <div className="bs-micro">02 · Review Record</div>
                      <div className="bs-doc-title" style={{ marginTop: 4 }}>Run Passport</div>
                    </div>
                    <span className="bs-stamp" data-tone="hot" data-press="true">FORMING</span>
                  </div>
                  <div className="bs-doc-custody">RUN-03FF0B64 · CLAUDE-CODE · SWORN-RECORD.V1</div>
                  <dl style={{ margin: "4px 0 0" }}>
                    <div className="bs-doc-row"><dt>Task</dt><dd>Fix the dashboard drawer focus trap</dd></div>
                    <div className="bs-doc-row"><dt>Identity</dt><dd>Claude Code — approved connection</dd></div>
                    <div className="bs-doc-row"><dt>Rules</dt><dd>2 loaded · <span style={{ color: "var(--bs-t3)" }}>No secrets in logs, Verify before final</span></dd></div>
                    <div className="bs-doc-row"><dt>Evidence</dt><dd data-quiet="true">Not yet prepared — forms when the agent finishes</dd></div>
                    <div className="bs-doc-row"><dt>Verify</dt><dd data-quiet="true">—</dd></div>
                    <div className="bs-doc-row"><dt>Decision</dt><dd data-quiet="true">Yours, when evidence lands</dd></div>
                  </dl>
                  <div className="bs-doc-actions">
                    <button className="bs-sign" type="button" style={{ color: "var(--bs-green)", borderColor: "color-mix(in srgb, var(--bs-green) 45%, transparent)" }}>Reviewed</button>
                    <button className="bs-sign" type="button">Follow-up</button>
                    <button className="bs-sign" type="button" style={{ color: "var(--bs-red)", borderColor: "color-mix(in srgb, var(--bs-red) 40%, transparent)" }}>Not accepted</button>
                  </div>
                  <div className="bs-titleblock">
                    <div><span className="bs-micro">Record</span><b>SWORN-RECORD.V1</b></div>
                    <div><span className="bs-micro">Sheet</span><b>1 / 1</b></div>
                    <div><span className="bs-micro">Rev</span><b>—</b></div>
                  </div>
                  <div className="bs-doc-foot"><span>AUDIT HISTORY PRESERVED</span><a href="#">FULL RECORD →</a></div>
                </div>
              </div>
            </div>

            <div className="bs-sect">
              <span className="bs-micro">03 · Run Ledger</span>
              <span className="bs-micro">247 RECORDED</span>
              <div className="bs-sect-right"><button className="bs-btn" type="button">All records →</button></div>
            </div>
            <table className="bs-table">
              <thead><tr><th style={{ width: "38%" }}>Task</th><th>Agent</th><th>Run</th><th>Age</th><th>Decision</th><th></th></tr></thead>
              <tbody>
                <tr><td>Implement anchored dashboard tour</td><td className="bs-mono">CLAUDE CODE</td><td className="bs-mono">03FF0B64</td><td className="bs-mono">13H</td><td><span className="bs-stamp" data-tone="good" style={{ fontSize: 10, padding: "2px 6px" }}>REVIEWED</span></td><td className="bs-mono">OPEN →</td></tr>
                <tr><td>Test agent instruction inbox</td><td className="bs-mono">CLAUDE CODE</td><td className="bs-mono">06E89186</td><td className="bs-mono">1D</td><td><span className="bs-stamp" data-tone="good" style={{ fontSize: 10, padding: "2px 6px" }}>REVIEWED</span></td><td className="bs-mono">OPEN →</td></tr>
                <tr><td>Add internal docs guardrail</td><td className="bs-mono">CODEX</td><td className="bs-mono">988B90C1</td><td className="bs-mono">7D</td><td><span className="bs-stamp" style={{ fontSize: 10, padding: "2px 6px" }}>FOLLOW-UP</span></td><td className="bs-mono">OPEN →</td></tr>
                <tr><td>Codex rule-loaded trial</td><td className="bs-mono">CODEX</td><td className="bs-mono">D62A0313</td><td className="bs-mono">10D</td><td><span className="bs-stamp" data-tone="dead" style={{ fontSize: 10, padding: "2px 6px" }}>NOT ACCEPTED</span></td><td className="bs-mono">OPEN →</td></tr>
                <tr><td>Rule-generation trial A′</td><td className="bs-mono">CODEX</td><td className="bs-mono">7E26FA43</td><td className="bs-mono">10D</td><td><span className="bs-stamp" data-tone="good" style={{ fontSize: 10, padding: "2px 6px" }}>REVIEWED</span></td><td className="bs-mono">OPEN →</td></tr>
              </tbody>
            </table>

            <div className="bs-sect"><span className="bs-micro">04 · First run / recorded (states gallery)</span></div>
            <div className="bs-gallery">
              <div>
                <div className="bs-state bs-display" data-tone="idle" style={{ fontSize: 24 }}>NO AGENTS ON THE FLOOR</div>
                <p style={{ color: "var(--bs-t2)", margin: "8px 0 0", maxWidth: "48ch" }}>
                  Connect a coding agent. After a human approves it, OathLock installs the automatic
                  workflow — the agent uses the floor on every normal task.
                </p>
                <div className="bs-cmd">
                  <span>npx --yes oathlock@latest init --agent-kind codex</span>
                  <button className="bs-btn" type="button" style={{ padding: "3px 8px", fontSize: 10 }}>COPY</button>
                </div>
                <div style={{ marginTop: 14 }}>
                  <div className="bs-step" data-done="true"><span className="bs-step-n">✓</span><div><b>Run the connect command</b><p>Connection registered.</p></div></div>
                  <div className="bs-step" data-now="true"><span className="bs-step-n">2</span><div><b>Approve in the browser</b><p>A human approves the claim; the workflow installs into AGENTS.md.</p></div></div>
                  <div className="bs-step" data-pending="true"><span className="bs-step-n">3</span><div><b>Agent verified on the floor</b><p>Lights the moment the agent loads rules.</p></div></div>
                </div>
              </div>
              <div>
                <div className="bs-micro" style={{ marginBottom: 8 }}>Recorded state (stamped)</div>
                <div className="bs-doc" style={{ padding: 0 }}>
                  <div className="bs-doc-head">
                    <div className="bs-doc-title">Run Passport</div>
                    <span className="bs-stamp" data-tone="good">REVIEWED</span>
                  </div>
                  <div className="bs-doc-custody">RUN-B4924A52 · CODEX · SWORN-RECORD.V1</div>
                  <dl style={{ margin: "4px 0 0" }}>
                    <div className="bs-doc-row"><dt>Evidence</dt><dd data-good="true">Approved agent evidence recorded</dd></div>
                    <div className="bs-doc-row"><dt>Verify</dt><dd>tests ✓ · lint ✓ · build ✓</dd></div>
                    <div className="bs-doc-row"><dt>Decision</dt><dd data-good="true">Reviewed · 2d ago · part of the review record</dd></div>
                    <div className="bs-doc-row"><dt>Memory</dt><dd>Earned 1 rule → “No secrets in logs”</dd></div>
                  </dl>
                </div>
              </div>
            </div>

            <div style={{ padding: "18px 0" }} className="bs-micro">
              REFERENCE · PURE DEFENSE DUAL-MODE · DAY DEFAULT · APPROVE BEFORE WIRING
            </div>
          </div>
        </div>
      </div>
      <script dangerouslySetInnerHTML={{ __html: TOGGLE_JS }} />
    </div>
  );
}
