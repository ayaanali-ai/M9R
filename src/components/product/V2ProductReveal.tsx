"use client";

import { useState } from "react";

const TABS = [
  ["watchfloor", "Watchfloor", "Every connected agent, one sourced state.", "Presence comes from authenticated events and a server lease. Quiet connections become stale or asleep instead of staying falsely active.", ["Codex · working · confirmed 8s ago", "Claude Code · evidence ready · confirmed 19s ago", "Cursor · asleep · no fresh run"]],
  ["run-room", "Run Room", "Coordination stays bounded and attributable.", "Dispatches, responses, scope collisions, and human decisions remain attached to the Controlled Run that produced them.", ["CHECK_REQUESTED · persisted", "CHECK_RESULT_RETURNED · acknowledged", "SCOPE_OVERLAP · human decision required"]],
  ["full-record", "Full Record", "What changed, why, and what remains unknown.", "The Run Passport separates reported activity, verification, limitations, and the exact evidence a human chose to record.", ["Scope · 3 files", "Verification · command and result retained", "Decision · awaiting human review"]],
  ["findings", "Findings", "Repository memory becomes reviewed knowledge.", "Agents publish observations, but a Finding becomes available to later runs only after a human reviews its source and limitations.", ["Observed · needs review", "Available · adopted by 2 later runs", "Retired · retained in audit history"]],
  ["efficiency", "Efficiency", "Known cost is reported. Missing cost stays unknown.", "Primary work and coordination overhead are separated wherever provider data exists. OathLock does not manufacture savings percentages.", ["Solo runs · deterministic coordination", "Token coverage · partial", "Savings estimate · not reported"]],
] as const;

export default function V2ProductReveal() {
  const [activeId, setActiveId] = useState<(typeof TABS)[number][0]>("watchfloor");
  const active = TABS.find((tab) => tab[0] === activeId) ?? TABS[0];
  return (
    <section className="lp-v2-reveal lp-reveal" aria-labelledby="v2-reveal-title">
      <div className="lp-v2-reveal-head">
        <div><p className="lp-v2-kicker">Example workspace · illustrative state</p><h2 id="v2-reveal-title">The private work network around the agents you already use.</h2></div>
        <p>Actual workspaces show only server-confirmed events. This example is fixed product data, not production telemetry.</p>
      </div>
      <div className="lp-v2-tabs" role="tablist" aria-label="OathLock V2 product areas">
        {TABS.map((tab) => <button key={tab[0]} type="button" role="tab" aria-selected={active[0] === tab[0]} className={active[0] === tab[0] ? "lp-v2-tab-active" : ""} onClick={() => setActiveId(tab[0])}>{tab[1]}</button>)}
      </div>
      <div role="tabpanel" className="lp-v2-panel">
        <div className="lp-v2-panel-copy"><span className="lp-v2-index">{String(TABS.indexOf(active) + 1).padStart(2, "0")}</span><h3>{active[2]}</h3><p>{active[3]}</p></div>
        <div className="lp-v2-instrument" aria-label={`${active[1]} example`}><div className="lp-v2-instrument-bar"><span>{active[1]}</span><span>EXAMPLE WORKSPACE</span></div>{active[4].map((row) => <div key={row} className="lp-v2-instrument-row">{row}</div>)}</div>
      </div>
    </section>
  );
}
