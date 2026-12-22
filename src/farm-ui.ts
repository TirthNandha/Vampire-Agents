import { FONT_LINKS, THEME_CSS } from "./theme.js";

/**
 * Renders the standalone "Night Farm: Workers & Labour" live observatory HTML application.
 * Shares the Doodle design system (src/theme.ts) while presenting a pastoral farm floor where
 * Omega agents and headless Tirion labourers toil, pass messages, and wield provided & built-in tools.
 */
export function farmHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Vampire Agents · Night Farm</title>
${FONT_LINKS}
<style>
${THEME_CSS}
  :root{
    --farm-meadow:#F1F8EC;--farm-grass:#8FBF7A;--farm-hay:#FEF9E7;--farm-straw:#D97706;
    --farm-barn:#FCEAE3;--farm-roof:#B45309;--farm-soil:#C9B393;--farm-pond:#E0F2FE;
  }
  body{min-height:100vh;display:flex;flex-direction:column;background:var(--color-surface)}
  button{font:inherit;color:inherit;cursor:pointer}

  .topbar{display:flex;align-items:center;justify-content:space-between;gap:var(--space-16);padding:var(--space-12) var(--space-24);border-bottom:1.5px solid var(--color-ink);background:var(--farm-hay);flex-wrap:wrap}
  .brand{display:flex;align-items:center;gap:var(--space-12);font:var(--text-24) var(--font-display);color:var(--color-secondary)}
  .brand svg{flex:none}
  .top-actions{display:flex;align-items:center;gap:var(--space-8);flex-wrap:wrap}
  .hint{color:var(--color-muted);font-size:var(--text-14)}
  kbd{padding:0 var(--space-4);border:1.5px solid var(--color-line);border-radius:var(--radius-sm);background:var(--color-surface);color:var(--color-muted)}
  th,.side-label,.kpi span,.meta-label{font:var(--text-14)/1.5 var(--font-mono);text-transform:uppercase;letter-spacing:.04em;color:var(--color-muted)}

  .layout{display:grid;grid-template-columns:276px minmax(0,1fr);flex:1;min-height:0}
  @media(max-width:980px){.layout{grid-template-columns:1fr}}
  .sidebar{background:var(--color-wash);border-right:1.5px solid var(--color-line);padding:var(--space-20,20px) var(--space-16);display:flex;flex-direction:column;gap:var(--space-24)}
  .side-label{margin:0 0 var(--space-8)}

  .repo-btn{width:100%;text-align:left;background:var(--color-surface);border:1.5px solid var(--color-line);border-radius:var(--radius-doodle);padding:var(--space-12);margin-bottom:var(--space-8)}
  .repo-btn:hover{border-color:var(--color-primary)}
  .repo-btn.active{border-color:var(--color-ink);background:var(--farm-meadow)}
  .repo-name{font-size:var(--text-16);color:var(--color-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .repo-sub{display:flex;justify-content:space-between;font-size:var(--text-14);color:var(--color-muted);margin-top:var(--space-4)}
  .dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--color-line);margin-right:var(--space-8);vertical-align:middle}
  .dot.running,.dot.toiling{background:var(--color-success);animation:pulse 1.5s infinite}
  .dot.communicating{background:var(--color-primary);animation:pulse 1.5s infinite}
  .dot.waiting,.dot.interrupted,.dot.alert{background:var(--color-warning)}
  .dot.finished{background:var(--color-secondary)}
  @keyframes pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.4;transform:scale(.88)}}

  .btn{display:inline-flex;align-items:center;gap:var(--space-4);padding:var(--space-4) var(--space-12);border:1.5px solid var(--color-ink);border-radius:var(--radius-doodle);background:var(--color-surface);color:var(--color-secondary);font-size:var(--text-14);text-decoration:none}
  .btn:hover{background:var(--color-primary-soft)}
  .btn.primary{background:var(--color-secondary);color:var(--color-surface)}
  .btn.primary:hover{background:var(--color-secondary-hover)}
  .btn.active-mode{background:var(--color-success-soft);border-color:var(--color-success);color:var(--color-success-text)}

  .workspace{padding:var(--space-24) var(--space-32);overflow-y:auto;display:flex;flex-direction:column;gap:var(--space-24)}
  @media(max-width:700px){.workspace{padding:var(--space-16)}}
  .proj-head{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:var(--space-16)}
  .proj-title{margin:0;font-size:var(--text-32);line-height:1.2;display:flex;align-items:center;gap:var(--space-12);flex-wrap:wrap}
  .proj-meta{font-size:var(--text-14);color:var(--color-muted);margin-top:var(--space-4)}

  .subnav{display:flex;gap:var(--space-16);border-bottom:1.5px solid var(--color-line);flex-wrap:wrap}
  .subtab{padding:var(--space-8) 0;border:0;background:none;color:var(--color-muted);font:var(--text-16) var(--font-display)}
  .subtab:hover{color:var(--color-text)}
  .subtab.active{color:var(--color-secondary);text-decoration:underline wavy var(--color-primary);text-decoration-thickness:2px;text-underline-offset:8px}

  .card{background:var(--color-surface);border:1.5px solid var(--color-ink);border-radius:var(--radius-doodle);padding:var(--space-16) var(--space-24)}
  .card-head{display:flex;align-items:center;justify-content:space-between;gap:var(--space-12);flex-wrap:wrap;margin-bottom:var(--space-12)}
  .card-title{margin:0;font-size:var(--text-24);color:var(--color-secondary)}
  .muted{color:var(--color-muted);font-size:var(--text-14)}
  .row{display:flex;gap:var(--space-8);flex-wrap:wrap;align-items:center}

  .replay-bar{display:flex;align-items:center;justify-content:space-between;gap:var(--space-12);flex-wrap:wrap;padding:var(--space-12) var(--space-16);background:var(--farm-hay);border:1.5px dashed var(--color-ink);border-radius:var(--radius-doodle)}
  .replay-slider{flex:1;min-width:160px;accent-color:var(--color-secondary)}

  .farm-stage{background:linear-gradient(180deg,#EBF7FD 0%,#F5FBF1 36%,#ECF6E5 100%);border:2px solid var(--color-ink);border-radius:var(--radius-doodle);overflow:hidden;position:relative}
  .farm-svg{display:block;width:100%;height:auto;user-select:none}
  .plot-group{cursor:pointer;transition:transform .16s ease}
  .plot-group:hover .plot-ring{stroke:var(--color-primary);stroke-width:3}
  .plot-group.selected .plot-ring{stroke:var(--color-secondary);stroke-width:3.5;stroke-dasharray:none}
  .worker-arm-swing{transform-box:fill-box;transform-origin:left center;animation:swing .75s ease-in-out infinite alternate}
  @keyframes swing{0%{transform:rotate(-14deg)}100%{transform:rotate(18deg)}}
  .spark{animation:sparkle .9s ease-in-out infinite alternate}
  @keyframes sparkle{0%{opacity:.25;transform:translateY(0)}100%{opacity:1;transform:translateY(-4px)}}
  .wheel-spin{transform-box:fill-box;transform-origin:center;animation:spin 7s linear infinite}
  @keyframes spin{to{transform:rotate(360deg)}}
  .trail-active{stroke-dasharray:7 5;animation:march 1s linear infinite}
  @keyframes march{to{stroke-dashoffset:-24}}

  .origin-tag{display:inline-flex;align-items:center;gap:4px;padding:1px 8px;border-radius:var(--radius-pill);font:600 12px/1.5 var(--font-mono);border:1.5px solid var(--color-ink)}
  .origin-tag.provided{background:var(--color-success-soft);border-color:var(--color-success);color:var(--color-success-text)}
  .origin-tag.builtin{background:var(--color-primary-soft);border-color:var(--color-secondary);color:var(--color-secondary)}
  .origin-tag.standby{background:var(--color-wash);border-color:var(--color-line);color:var(--color-muted)}

  .crew-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:var(--space-12)}
  .worker-card{background:var(--color-surface);border:1.5px solid var(--color-line);border-radius:var(--radius-doodle);padding:var(--space-12) var(--space-16);text-align:left;transition:border-color .15s}
  .worker-card:hover{border-color:var(--color-primary)}
  .worker-card.selected{border-color:var(--color-ink);background:var(--farm-hay)}
  .worker-card.toiling{border-color:var(--color-success);background:var(--farm-meadow)}
  .worker-card.alert{border-color:var(--color-warning);background:var(--color-warning-soft)}
  .worker-top{display:flex;align-items:center;justify-content:space-between;gap:var(--space-8)}
  .worker-name{font:var(--text-18) var(--font-display);color:var(--color-secondary)}
  .worker-station{font:12px var(--font-mono);color:var(--color-muted)}
  .worker-speech{margin:var(--space-8) 0;font-size:var(--text-14);color:var(--color-text);min-height:2.6em}
  .worker-stats{display:flex;gap:var(--space-12);font:12px var(--font-mono);color:var(--color-muted);border-top:1px dashed var(--color-line);padding-top:var(--space-8)}

  .two-col{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--space-16)}
  @media(max-width:1080px){.two-col{grid-template-columns:1fr}}

  .pills{display:flex;flex-wrap:wrap;gap:var(--space-8)}
  .pill{padding:0 var(--space-12);border:1.5px solid var(--color-line);border-radius:var(--radius-pill);background:var(--color-surface);font-size:var(--text-14);line-height:1.85}
  .pill:hover{border-color:var(--color-ink)}
  .pill.active{background:var(--color-secondary);border-color:var(--color-secondary);color:var(--color-surface)}
  .search{font:var(--text-14) var(--font-primary);color:var(--color-text);background:var(--color-surface);border:1.5px solid var(--color-line);border-radius:var(--radius-doodle);padding:var(--space-4) var(--space-12);min-width:276px}

  .msg-list{display:flex;flex-direction:column;gap:var(--space-8);max-height:38rem;overflow-y:auto;padding-right:4px}
  .msg-item{border:1.5px solid var(--color-line);border-radius:var(--radius-doodle);padding:var(--space-12) var(--space-16);background:var(--color-surface);cursor:pointer}
  .msg-item:hover{border-color:var(--color-primary)}
  .msg-item.handoff{background:var(--color-warning-soft);border-color:var(--color-warning)}
  .msg-item.thinking{background:var(--color-wash);border-style:dashed}
  .msg-head{display:flex;align-items:center;justify-content:space-between;gap:var(--space-8);flex-wrap:wrap;margin-bottom:4px}
  .msg-route{display:flex;align-items:center;gap:6px;font:600 var(--text-14) var(--font-mono);color:var(--color-secondary)}
  .msg-body{margin-top:var(--space-8);padding:var(--space-12);background:var(--color-wash);border-radius:var(--radius-sm);font:13px/1.55 var(--font-mono);white-space:pre-wrap;overflow-wrap:anywhere;max-height:18rem;overflow-y:auto}

  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:var(--space-16)}
  .kpi{padding:var(--space-12) var(--space-16);border:1.5px dashed var(--color-line);border-radius:var(--radius-doodle);background:var(--color-wash)}
  .kpi b{display:block;font-size:var(--text-32);color:var(--color-secondary);line-height:1.25}
  .kpi small{display:block;font-size:var(--text-14);color:var(--color-muted)}

  .tool-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:var(--space-12)}
  .tool-card{border:1.5px solid var(--color-line);border-radius:var(--radius-doodle);padding:var(--space-12) var(--space-16);background:var(--color-surface);display:flex;flex-direction:column;gap:6px}
  .tool-card.used-provided{border-color:var(--color-success);background:#F8FDF9}
  .tool-card.used-builtin{border-color:var(--color-secondary);background:#F9FCFF}
  .tool-card.unused{opacity:.82;border-style:dashed}

  table{width:100%;border-collapse:collapse}
  th{text-align:left;padding:var(--space-8);font-weight:400;border-bottom:1.5px solid var(--color-ink)}
  td{padding:var(--space-8);border-bottom:1px dashed var(--color-line);vertical-align:top;font-size:var(--text-14)}
  tr.clickable{cursor:pointer}
  tr.clickable:hover,tr.selected{background:var(--color-primary-soft)}
  .scroll{overflow:auto;max-height:32rem}
  .empty{padding:var(--space-16);color:var(--color-muted)}
  .hidden{display:none!important}
</style>
</head>
<body>
<header class="topbar">
  <div class="brand">
    <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="var(--color-secondary)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M4 28h24M9 28l2-13h10l2 13" fill="#FCEAE3"/>
      <path d="M8 15l8-6 8 6" fill="#FDE68A"/>
      <circle cx="16" cy="14" r="2.2" fill="var(--color-primary)"/>
      <path d="M16 14L9 7M16 14l7-7M16 14l-7 7M16 14l7 7" stroke="var(--color-secondary)"/>
    </svg>
    <span>Vampire Agents &middot; Night Farm</span>
    <span id="live-pill" class="badge">Connecting&hellip;</span>
  </div>
  <div class="top-actions">
    <span class="hint"><kbd>1</kbd>&ndash;<kbd>4</kbd> pastures &middot; <kbd>Space</kbd> replay/pause &middot; <kbd>/</kbd> filter</span>
    <button type="button" class="btn active-mode" id="live-mode-btn">&#9679; Live Watch</button>
    <button type="button" class="btn" id="replay-mode-btn">&#9654; Replay Shift</button>
    <button type="button" class="btn" id="refresh-btn">Refresh</button>
  </div>
</header>

<div class="layout">
  <aside class="sidebar">
    <div>
      <p class="side-label">Farm Targets</p>
      <div id="repo-list"></div>
    </div>
    <div>
      <p class="side-label">Tool Legend</p>
      <div style="display:grid;gap:8px;font-size:var(--text-14)">
        <div><span class="origin-tag provided">PROVIDED</span> Custom Omega tools &amp; SonarQube MCP tools we gave the crew</div>
        <div><span class="origin-tag builtin">BUILT-IN</span> Native Tirion &amp; Omega runtime tools agents pick on their own</div>
        <div><span class="origin-tag standby">STANDBY</span> Provisioned tool with 0 calls so far tonight</div>
      </div>
    </div>
    <div id="farm-vital-box"></div>
  </aside>

  <main class="workspace">
    <div id="proj-header" class="proj-head"></div>

    <div id="replay-bar" class="replay-bar hidden">
      <div class="row">
        <button type="button" class="btn" id="rp-prev" title="Previous step">&larr;</button>
        <button type="button" class="btn primary" id="rp-play">Pause</button>
        <button type="button" class="btn" id="rp-next" title="Next step">&rarr;</button>
        <button type="button" class="btn" id="rp-speed">1&times;</button>
      </div>
      <input type="range" id="rp-slider" class="replay-slider" min="0" max="0" value="0" aria-label="Replay timeline">
      <span id="rp-caption" class="muted" style="min-width:220px;text-align:right">Step 0 / 0</span>
    </div>

    <nav class="subnav" aria-label="Farm views">
      <button type="button" class="subtab active" data-view="field">1 &middot; Farm Field (Workers &amp; Labour)</button>
      <button type="button" class="subtab" data-view="comms">2 &middot; Barn Post (Message Passing)</button>
      <button type="button" class="subtab" data-view="tools">3 &middot; Tool Shed (Provided vs Built-in)</button>
      <button type="button" class="subtab" data-view="forge">4 &middot; Blacksmith Forge (Tirion Sessions)</button>
    </nav>

    <section id="view-field">
      <div class="farm-stage" id="farm-stage-box"></div>
      <div id="worker-inspector" class="card hidden" style="margin-top:var(--space-16)"></div>
      <div style="margin-top:var(--space-16)">
        <div class="card-head">
          <h2 class="card-title">Crew &amp; Labourers on Duty</h2>
          <span class="muted">Click any worker on the field or roster to inspect their tools, thoughts &amp; messages</span>
        </div>
        <div id="crew-grid" class="crew-grid"></div>
      </div>
      <div class="two-col" style="margin-top:var(--space-16)">
        <div class="card">
          <div class="card-head">
            <h2 class="card-title">Live Parcel Post (Agent Messages)</h2>
            <button type="button" class="btn" data-view="comms">All messages &rarr;</button>
          </div>
          <div id="field-msgs" class="msg-list" style="max-height:22rem"></div>
        </div>
        <div class="card">
          <div class="card-head">
            <h2 class="card-title">Live Tool Swings (Provided &amp; Built-in)</h2>
            <button type="button" class="btn" data-view="tools">Open Tool Shed &rarr;</button>
          </div>
          <div id="field-tools" class="msg-list" style="max-height:22rem"></div>
        </div>
      </div>
    </section>

    <section id="view-comms" class="hidden">
      <div class="card" style="margin-bottom:var(--space-16)">
        <div class="card-head">
          <h2 class="card-title">Active Communication Trails</h2>
          <span class="muted">Click a route pill to filter messages between two workers</span>
        </div>
        <div id="edge-pills" class="pills"></div>
      </div>
      <div class="card">
        <div class="card-head">
          <div id="channel-pills" class="pills"></div>
          <input id="msg-search" class="search" type="search" placeholder="Filter messages by package, worker or text" aria-label="Filter messages">
        </div>
        <div id="comms-list" class="msg-list"></div>
      </div>
    </section>

    <section id="view-tools" class="hidden">
      <div id="tools-kpis" class="kpis" style="margin-bottom:var(--space-16)"></div>
      <div class="card" style="margin-bottom:var(--space-16)">
        <div class="card-head">
          <h2 class="card-title">The Tool Rack &mdash; Provided vs Not Provided (Built-in)</h2>
          <input id="tool-search" class="search" type="search" placeholder="Filter tools or targets" aria-label="Filter tools">
        </div>
        <div class="row" style="justify-content:space-between;margin-bottom:var(--space-16)">
          <div id="tool-origin-pills" class="pills"></div>
          <div id="tool-used-pills" class="pills"></div>
        </div>
        <div id="tool-rack-grid" class="tool-grid"></div>
      </div>
      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Live Workbench Stream (Chronological Tool Calls)</h2>
          <span class="muted">Click any call to inspect arguments, target &amp; redacted output</span>
        </div>
        <div class="scroll">
          <table>
            <thead><tr><th>Time</th><th>Worker</th><th>Tool</th><th>Origin</th><th>Target / Command</th><th>Status</th><th>Duration</th></tr></thead>
            <tbody id="tool-calls-tbody"></tbody>
          </table>
        </div>
      </div>
    </section>

    <section id="view-forge" class="hidden">
      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Tirion Blacksmith Forge &mdash; Headless Subagent Labourers</h2>
          <span class="badge">gemini-4-neon &middot; LocalSandbox</span>
        </div>
        <p class="muted" style="margin:0 0 var(--space-12)">Every headless Tirion session supervised by Omega: Triage read-only code checks (<code>--mode ask</code>) and code / CI / SonarQube repairs (<code>--mode build</code>).</p>
        <div class="scroll">
          <table>
            <thead><tr><th>Session</th><th>Job &amp; Mode</th><th>Package / Branch</th><th>Tools (Provided / Built-in)</th><th>Cost</th><th>Time</th><th>Status</th><th>Latest Thought / Verdict</th></tr></thead>
            <tbody id="forge-tbody"></tbody>
          </table>
        </div>
      </div>
    </section>
  </main>
</div>
<!-- FARM_SCRIPT_PLACEHOLDER -->
<script>
const S = {
  data: null,
  selectedConfig: null,
  view: "field",
  selectedWorker: null,
  mode: "live",
  replayPlaying: false,
  replayIndex: 0,
  replaySpeed: 1,
  replayTimer: null,
  msgChannel: "all",
  msgEdge: null,
  msgQuery: "",
  expandedMsgs: new Set(),
  toolOrigin: "all",
  toolUsed: "all",
  toolQuery: "",
  expandedCalls: new Set()
};

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const shortText = (v, n) => { const s = String(v ?? "").replace(/\\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const toneOf = (s) => (s === "running" || s === "toiling" || s === "completed" || s === "ok" || s === "ready") ? "ok"
  : (s === "waiting" || s === "interrupted" || s === "alert" || s === "needs_human" || s === "cancelled") ? "warn"
  : (s === "failed" || s === "error" || s === "denied" || s === "parked") ? "err" : "";

const STATIONS = {
  foreman:    { x: 140, y: 135, roof: "#C2410C", fill: "#FCEAE3", hat: "sheriff" },
  scout:      { x: 395, y: 112, roof: "#B45309", fill: "#FEF3C7", hat: "straw" },
  triage:     { x: 670, y: 126, roof: "#9A3412", fill: "#FCEAE3", hat: "cap" },
  maintainer: { x: 965, y: 120, roof: "#78350F", fill: "#FEF9E7", hat: "lantern" },
  upgrader:   { x: 185, y: 350, roof: "#15803D", fill: "#DCFCE7", hat: "gardener" },
  tester:     { x: 470, y: 365, roof: "#1D4ED8", fill: "#E0F2FE", hat: "miller" },
  tirion:     { x: 755, y: 348, roof: "#B91C1C", fill: "#FEE2E2", hat: "smith" },
  gatekeeper: { x: 990, y: 342, roof: "#263D5B", fill: "#E8F6FC", hat: "warden" },
  reporter:   { x: 595, y: 486, roof: "#D97706", fill: "#FEF3C7", hat: "visor" }
};

function buildingSvg(id, st, active) {
  if (id === "foreman") {
    return '<path d="M-46,16 L-46,-14 L-12,-36 L22,-14 L22,16 Z" fill="' + st.fill + '" stroke="#263D5B" stroke-width="2"/>' +
      '<path d="M-52,-12 L-12,-39 L28,-12" fill="none" stroke="' + st.roof + '" stroke-width="3"/>' +
      '<rect x="-20" y="-4" width="14" height="20" fill="#fff" stroke="#263D5B" stroke-width="1.6"/>' +
      '<circle cx="-12" cy="-23" r="4" fill="#FDE68A" stroke="#263D5B" stroke-width="1.5"/>';
  }
  if (id === "scout") {
    return '<path d="M-36,18 L-26,-26 M-6,18 L-16,-26 M-31,-4 H-11" stroke="#78350F" stroke-width="2.2"/>' +
      '<rect x="-34" y="-38" width="26" height="13" rx="2" fill="' + st.fill + '" stroke="#263D5B" stroke-width="2"/>' +
      '<path d="M-38,-38 L-21,-49 L-4,-38" fill="' + st.roof + '" stroke="#263D5B" stroke-width="1.8"/>';
  }
  if (id === "triage") {
    return '<path d="M-50,16 V-12 L-36,-28 L-14,-36 L8,-28 L22,-12 V16 Z" fill="' + st.fill + '" stroke="#263D5B" stroke-width="2"/>' +
      '<rect x="-26" y="-8" width="24" height="24" fill="#fff" stroke="#263D5B" stroke-width="1.6"/>' +
      '<path d="M-26,-8 L-2,16 M-2,-8 L-26,16" stroke="#C2410C" stroke-width="1.4"/>';
  }
  if (id === "maintainer") {
    return '<path d="M-46,16 V-16 H16 V16 M-46,-2 H16 M-26,-16 V16 M-6,-16 V16" fill="none" stroke="#78350F" stroke-width="2.2"/>' +
      '<rect x="-22" y="-26" width="26" height="12" rx="2" fill="#FEF3C7" stroke="#263D5B" stroke-width="1.6"/>' +
      '<text x="-9" y="-17" text-anchor="middle" font-family="JetBrains Mono" font-size="8" fill="#92400E">GATE</text>';
  }
  if (id === "upgrader") {
    return '<path d="M-48,16 V-8 Q-16,-38 16,-8 V16 Z" fill="#ECFDF5" stroke="#15803D" stroke-width="2"/>' +
      '<path d="M-32,16 V-20 M-16,16 V-24 M0,16 V-20 M-48,2 H16" stroke="#86EFAC" stroke-width="1.4"/>' +
      '<path d="M-28,12 q3,-8 8,-6 q-2,-7 6,-4" fill="none" stroke="#16A34A" stroke-width="2"/>';
  }
  if (id === "tester") {
    return '<rect x="-48" y="-18" width="46" height="34" rx="3" fill="' + st.fill + '" stroke="#263D5B" stroke-width="2"/>' +
      '<g class="' + (active ? "wheel-spin" : "") + '"><circle cx="-46" cy="2" r="16" fill="#BAE6FD" stroke="#263D5B" stroke-width="2"/>' +
      '<path d="M-62,2 H-30 M-46,-14 V18 M-57,-9 L-35,13 M-35,-9 L-57,13" stroke="#263D5B" stroke-width="1.5"/></g>';
  }
  if (id === "tirion") {
    return '<rect x="-50" y="-18" width="52" height="34" rx="3" fill="' + st.fill + '" stroke="#263D5B" stroke-width="2"/>' +
      '<rect x="-42" y="-34" width="12" height="16" fill="#991B1B" stroke="#263D5B" stroke-width="1.8"/>' +
      '<path d="M-8,16 L4,16 L2,8 L8,5 L-10,5 L-6,8 Z" fill="#374151" stroke="#111827" stroke-width="1.5"/>' +
      (active ? '<g class="spark" stroke="#D97706" stroke-width="2"><path d="M0,-2 l-5,-7 M4,-1 l6,-8 M-3,-4 l1,-9"/></g>' : '');
  }
  if (id === "gatekeeper") {
    return '<path d="M-42,16 V-22 Q-20,-38 2,-22 V16 Z" fill="' + st.fill + '" stroke="#263D5B" stroke-width="2"/>' +
      '<path d="M-42,-10 H2 M-42,3 H2" stroke="#93C5FD" stroke-width="1.5"/>' +
      '<circle cx="-20" cy="-23" r="5" fill="#DCFCE7" stroke="#16A34A" stroke-width="1.6"/>';
  }
  return '<rect x="-44" y="-14" width="46" height="30" rx="3" fill="' + st.fill + '" stroke="#263D5B" stroke-width="2"/>' +
    '<path d="M-48,-14 L-21,-32 L6,-14" fill="#FDE68A" stroke="#263D5B" stroke-width="1.8"/>' +
    '<path d="M-21,-32 V-43 M-21,-41 L-12,-38 L-21,-35" fill="#D97706" stroke="#263D5B" stroke-width="1.5"/>';
}

function workerFigureSvg(w, st, active) {
  const x = 30;
  const hat = st.hat === "straw"
    ? '<ellipse cx="' + x + '" cy="-25" rx="14" ry="3.5" fill="#FDE047" stroke="#263D5B" stroke-width="1.6"/><path d="M' + (x-7) + ',-25 q7,-9 14,0" fill="#FACC15" stroke="#263D5B" stroke-width="1.6"/>'
    : st.hat === "smith"
      ? '<path d="M' + (x-9) + ',-23 q9,-8 18,0 Z" fill="#DC2626" stroke="#263D5B" stroke-width="1.5"/>'
      : '<path d="M' + (x-10) + ',-23 q10,-9 20,0 l4,2 h-24 Z" fill="#49B6E5" stroke="#263D5B" stroke-width="1.5"/>';
  const smile = w.state === "alert"
    ? '<path d="M' + (x-3) + ',-12 q3,-3 6,0" fill="none" stroke="#263D5B" stroke-width="1.5"/>'
    : '<path d="M' + (x-4) + ',-13 q4,4 8,0" fill="none" stroke="#263D5B" stroke-width="1.5"/>';
  const toolArmCls = active ? "worker-arm-swing" : "";
  const prop = w.id === "tirion"
    ? '<path d="M' + (x+14) + ',-6 L' + (x+22) + ',-16 M' + (x+19) + ',-18 l6,4 l-3,4 l-6,-4 Z" fill="#4B5563" stroke="#263D5B" stroke-width="1.5"/>'
    : w.id === "scout" || w.id === "triage"
      ? '<circle cx="' + (x+19) + '" cy="-11" r="4.5" fill="#E0F2FE" stroke="#263D5B" stroke-width="1.5"/><path d="M' + (x+14) + ',-6 L' + (x+16) + ',-8" stroke="#263D5B" stroke-width="1.6"/>'
      : '<rect x="' + (x+14) + '" y="-15" width="9" height="11" rx="1.5" fill="#fff" stroke="#263D5B" stroke-width="1.4"/>';
  return '<g>' +
    '<circle cx="' + x + '" cy="-16" r="8.5" fill="#fff" stroke="#263D5B" stroke-width="2"/>' +
    '<circle cx="' + (x-3) + '" cy="-17" r="1.2" fill="#263D5B"/><circle cx="' + (x+3) + '" cy="-17" r="1.2" fill="#263D5B"/>' +
    smile + hat +
    '<path d="M' + x + ',-7 V10 M' + x + ',10 L' + (x-6) + ',22 M' + x + ',10 L' + (x+6) + ',22 M' + x + ',-2 L' + (x-10) + ',6" fill="none" stroke="#263D5B" stroke-width="2" stroke-linecap="round"/>' +
    '<g class="' + toolArmCls + '"><path d="M' + x + ',-2 L' + (x+14) + ',-6" fill="none" stroke="#263D5B" stroke-width="2" stroke-linecap="round"/>' + prop + '</g>' +
  '</g>';
}

function currentProject() {
  if (!S.data?.projects?.length) return null;
  return S.data.projects.find((p) => p.configFile === S.selectedConfig) || S.data.projects[0];
}

function buildReplayFrames(p) {
  const frames = [];
  for (const m of p.messages) {
    frames.push({ kind: "msg", at: m.at, ts: Date.parse(m.at) || 0, msg: m });
  }
  for (const tc of p.toolCalls) {
    frames.push({ kind: "tool", at: tc.at, ts: Date.parse(tc.at) || 0, call: tc });
  }
  frames.sort((a, b) => a.ts - b.ts);
  return frames;
}

function edgePath(aId, bId) {
  const a = STATIONS[aId];
  const b = STATIONS[bId];
  if (!a || !b) return "";
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2 - 28;
  return "M" + a.x + "," + a.y + " Q" + mx + "," + my + " " + b.x + "," + b.y;
}

function renderFarmSvg(p) {
  const frames = S.mode === "replay" ? buildReplayFrames(p) : [];
  const activeFrame = S.mode === "replay" && frames.length ? frames[Math.min(S.replayIndex, frames.length - 1)] : null;

  const liveLeadMsg = p.messages[0];
  const highlightEdge = activeFrame?.kind === "msg"
    ? { from: activeFrame.msg.from, to: activeFrame.msg.to, text: activeFrame.msg.summary, channel: activeFrame.msg.channel }
    : (p.status === "running" && liveLeadMsg && liveLeadMsg.from !== liveLeadMsg.to)
      ? { from: liveLeadMsg.from, to: liveLeadMsg.to, text: liveLeadMsg.summary, channel: liveLeadMsg.channel }
      : (p.edges[0] ? { from: p.edges[0].from, to: p.edges[0].to, text: p.edges[0].lastSummary, channel: p.edges[0].channels[0] } : null);

  const replayWorkerId = activeFrame?.kind === "tool" ? activeFrame.call.worker : activeFrame?.kind === "msg" ? activeFrame.msg.from : null;
  const replayReceiverId = activeFrame?.kind === "msg" ? activeFrame.msg.to : null;

  const trails = p.edges.slice(0, 10).map((ed) => {
    const d = edgePath(ed.from, ed.to);
    if (!d) return "";
    const isHot = highlightEdge && highlightEdge.from === ed.from && highlightEdge.to === ed.to;
    const a = STATIONS[ed.from];
    const b = STATIONS[ed.to];
    const lx = Math.round((a.x + b.x) / 2);
    const ly = Math.round((a.y + b.y) / 2 - 16);
    const stroke = ed.channels.includes("handoff") ? "#D97706" : isHot ? "#263D5B" : "#94A3B8";
    return '<g>' +
      '<path d="' + d + '" fill="none" stroke="' + stroke + '" stroke-width="' + (isHot ? "2.6" : "1.6") + '" stroke-dasharray="6 5" class="' + (isHot ? "trail-active" : "") + '" opacity="' + (isHot ? "0.95" : "0.55") + '"/>' +
      '<rect x="' + (lx - 18) + '" y="' + (ly - 9) + '" width="36" height="16" rx="8" fill="#fff" stroke="' + stroke + '" stroke-width="1.3"/>' +
      '<text x="' + lx + '" y="' + (ly + 3) + '" text-anchor="middle" font-family="JetBrains Mono" font-size="10" fill="#263D5B">&times;' + ed.count + '</text>' +
      (isHot ? '<g><rect x="-10" y="-7" width="20" height="14" rx="3" fill="#FEF3C7" stroke="#263D5B" stroke-width="1.6"/><path d="M-9,-6 L0,1 L9,-6" fill="none" stroke="#263D5B" stroke-width="1.3"/><animateMotion dur="1.9s" repeatCount="indefinite" path="' + d + '"/></g>' : '') +
    '</g>';
  }).join("");

  const plots = p.workers.map((w) => {
    const st = STATIONS[w.id];
    if (!st) return "";
    const isReplayActor = S.mode === "replay" && (w.id === replayWorkerId || w.id === replayReceiverId);
    const effectiveState = S.mode === "replay"
      ? (w.id === replayWorkerId ? (activeFrame?.kind === "tool" ? "toiling" : "communicating") : w.id === replayReceiverId ? "communicating" : "resting")
      : w.state;
    const active = effectiveState === "toiling" || effectiveState === "communicating";
    const selected = S.selectedWorker === w.id;

    const toolName = S.mode === "replay" && activeFrame?.kind === "tool" && activeFrame.call.worker === w.id
      ? activeFrame.call.tool
      : w.currentTool;
    const toolOrigin = S.mode === "replay" && activeFrame?.kind === "tool" && activeFrame.call.worker === w.id
      ? activeFrame.call.origin
      : w.currentToolOrigin;

    const speechLine = S.mode === "replay" && isReplayActor
      ? (activeFrame.kind === "tool" ? (activeFrame.call.tool + ": " + activeFrame.call.target) : activeFrame.msg.summary)
      : w.speech;

    const ringStroke = effectiveState === "toiling" ? "#16A34A" : effectiveState === "communicating" ? "#49B6E5" : effectiveState === "alert" ? "#D97706" : "#CBD5E1";
    const ringFill = effectiveState === "toiling" ? "#DCFCE7" : effectiveState === "alert" ? "#FEF3C7" : "#FFFFFF";

    const toolPill = toolName
      ? '<g transform="translate(0, 42)">' +
        '<rect x="-66" y="-10" width="132" height="19" rx="9" fill="' + (toolOrigin === "provided" ? "#DCFCE7" : "#E8F6FC") + '" stroke="' + (toolOrigin === "provided" ? "#16A34A" : "#263D5B") + '" stroke-width="1.4"/>' +
        '<text x="0" y="3" text-anchor="middle" font-family="JetBrains Mono" font-size="9.5" fill="#111827">' +
        esc((toolOrigin === "provided" ? "[P] " : "[B] ") + shortText(toolName, 17)) + '</text></g>'
      : '';

    const showBubble = active || effectiveState === "alert" || selected;
    const bubble = showBubble
      ? '<g transform="translate(0, -64)">' +
        '<rect x="-92" y="-22" width="184" height="28" rx="8" fill="#FFFFFF" stroke="#263D5B" stroke-width="1.6"/>' +
        '<path d="M-6,6 L2,14 L10,6" fill="#FFFFFF" stroke="#263D5B" stroke-width="1.6"/>' +
        '<text x="0" y="-4" text-anchor="middle" font-family="Delius, sans-serif" font-size="11" fill="#111827">' +
        esc(shortText(speechLine, 30)) + '</text></g>'
      : '';

    return '<g class="plot-group ' + (selected ? "selected" : "") + '" transform="translate(' + st.x + ' ' + st.y + ')" data-worker-id="' + esc(w.id) + '" role="button" tabindex="0" aria-label="' + esc(w.name + " at " + w.station) + '">' +
      '<ellipse class="plot-ring" cx="-4" cy="14" rx="68" ry="26" fill="' + ringFill + '" fill-opacity="0.78" stroke="' + ringStroke + '" stroke-width="' + (active ? "2.8" : "1.8") + '" stroke-dasharray="' + (active ? "none" : "5 4") + '"/>' +
      buildingSvg(w.id, st, effectiveState === "toiling") +
      workerFigureSvg({ ...w, state: effectiveState }, st, effectiveState === "toiling") +
      '<text x="-4" y="31" text-anchor="middle" font-family="Delius Swash Caps, Delius, sans-serif" font-size="13" fill="#263D5B">' + esc(w.name) + '</text>' +
      toolPill +
      bubble +
    '</g>';
  }).join("");

  const bannerText = S.mode === "replay" && activeFrame
    ? ("REPLAY: " + (activeFrame.kind === "msg"
        ? (activeFrame.msg.from + " → " + activeFrame.msg.to + ": " + shortText(activeFrame.msg.summary, 74))
        : (activeFrame.call.worker + " used [" + activeFrame.call.origin.toUpperCase() + "] " + activeFrame.call.tool + " on " + shortText(activeFrame.call.target, 54))))
    : p.activeItem
      ? ("NOW IN FIELD: " + p.activeItem.name + " (" + p.activeItem.from + " → " + p.activeItem.to + ") · step: " + p.activeItem.activeStep)
      : ("PASTURE STATUS: " + p.status + " · " + p.messages.length + " messages & " + p.toolCalls.length + " tool calls recorded");

  document.getElementById("farm-stage-box").innerHTML =
    '<svg class="farm-svg" viewBox="0 0 1120 555" role="img" aria-label="Night Farm Workers and Labour Map">' +
      '<defs>' +
        '<filter id="farm-wobble"><feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves="2" seed="5"/><feDisplacementMap in="SourceGraphic" scale="1.6"/></filter>' +
      '</defs>' +
      '<!-- Hills, stream & wooden fences -->' +
      '<path d="M0,210 Q280,170 560,205 T1120,195 V555 H0 Z" fill="#E6F4DE" opacity="0.7"/>' +
      '<path d="M0,415 Q340,385 700,420 T1120,405 V555 H0 Z" fill="#D9EECF" opacity="0.65"/>' +
      '<path d="M415,210 Q445,300 430,390 T475,555" fill="none" stroke="#BAE6FD" stroke-width="22" stroke-linecap="round" opacity="0.7"/>' +
      '<path d="M140,145 L395,122 L670,136 L965,130 M670,136 L185,360 L470,375 L755,358 L990,352 L595,492" fill="none" stroke="#D6C3A5" stroke-width="10" stroke-linecap="round" stroke-linejoin="round" opacity="0.55"/>' +
      '<g stroke="#A16207" stroke-width="1.8" opacity="0.45"><path d="M36,242 H190 M48,234 V252 M92,234 V252 M136,234 V252 M180,234 V252"/></g>' +
      '<!-- Moon & stars -->' +
      '<path d="M1066,34 a16,16 0 1,0 14,24 a13,13 0 1,1 -14,-24 Z" fill="#FDE047" stroke="#CA8A04" stroke-width="1.4"/>' +
      trails +
      plots +
      '<g transform="translate(18, 18)">' +
        '<rect x="0" y="0" width="690" height="28" rx="8" fill="#FFFFFF" fill-opacity="0.92" stroke="#263D5B" stroke-width="1.5"/>' +
        '<text x="12" y="18" font-family="JetBrains Mono" font-size="11.5" fill="#263D5B">' + esc(bannerText) + '</text>' +
      '</g>' +
    '</svg>';
}

function originBadge(origin, category) {
  const cls = origin === "provided" ? "provided" : "builtin";
  const txt = origin === "provided"
    ? (category === "mcp_provided" ? "PROVIDED · MCP" : "PROVIDED · OMEGA")
    : (category === "omega_builtin" ? "BUILT-IN · OMEGA" : "BUILT-IN · TIRION");
  return '<span class="origin-tag ' + cls + '">' + esc(txt) + '</span>';
}

function renderSidebar() {
  const projects = S.data.projects;
  const repoHtml = projects.map((p) => {
    const done = p.counts.ready + p.counts.needsHuman + p.counts.parked;
    return '<button type="button" class="repo-btn ' + (p.configFile === S.selectedConfig ? "active" : "") + '" data-repo-config="' + esc(p.configFile) + '">' +
      '<div class="repo-name"><i class="dot ' + esc(p.status) + '"></i>' + esc(p.repo.split("/")[1] || p.repo) + '</div>' +
      '<div class="repo-sub"><span>' + esc(p.status) + ' &middot; ' + done + '/' + p.counts.queued + '</span><span>$' + p.spend.totalUsd.toFixed(2) + '</span></div>' +
      '<div class="repo-sub"><span>' + p.messages.length + ' msgs</span><span>' + (p.toolSummary.providedCalls + p.toolSummary.builtinCalls) + ' tools</span></div>' +
    '</button>';
  }).join("");
  if (S._repoHtml !== repoHtml) {
    S._repoHtml = repoHtml;
    document.getElementById("repo-list").innerHTML = repoHtml;
  }

  const p = currentProject();
  if (!p) return;
  const activeWorkers = p.workers.filter((w) => w.state === "toiling" || w.state === "communicating").length;
  document.getElementById("farm-vital-box").innerHTML =
    '<p class="side-label">Pasture Pulse</p>' +
    '<div style="display:grid;gap:6px;font-size:var(--text-14)">' +
      '<div class="row" style="justify-content:space-between"><span>Active workers</span><span class="badge ' + (activeWorkers ? "ok" : "") + '">' + activeWorkers + ' / ' + p.workers.length + '</span></div>' +
      '<div class="row" style="justify-content:space-between"><span>Provided tools</span><span class="badge ok">' + p.toolSummary.providedUsed + '/' + p.toolSummary.providedTotal + ' used (' + p.toolSummary.providedCalls + '&times;)</span></div>' +
      '<div class="row" style="justify-content:space-between"><span>Built-in tools</span><span class="badge">' + p.toolSummary.builtinUsed + '/' + p.toolSummary.builtinTotal + ' used (' + p.toolSummary.builtinCalls + '&times;)</span></div>' +
      '<div class="row" style="justify-content:space-between"><span>Policy denials</span><span class="badge ' + (p.toolSummary.denials ? "warn" : "") + '">' + p.toolSummary.denials + ' blocked</span></div>' +
      '<div class="row" style="justify-content:space-between"><span>Risky handoffs</span><span class="badge ' + (p.counts.riskyHandoffs ? "warn" : "") + '">' + p.counts.riskyHandoffs + ' held</span></div>' +
    '</div>';
}

function renderHeader(p) {
  const cmds = p.activeCommands.length
    ? ' &middot; live OS child: <code>' + esc(p.activeCommands.map((c) => c.command + " #" + c.pid).join(", ")) + '</code>'
    : '';
  document.getElementById("proj-header").innerHTML =
    '<div><h1 class="proj-title"><span>' + esc(p.repo) + '</span>' +
      '<span class="badge ' + toneOf(p.status) + '">' + esc(p.status) + (p.pid ? " &middot; pid " + p.pid : "") + '</span>' +
      '<span class="badge">base ' + esc(p.baseBranch) + '</span></h1>' +
      '<div class="proj-meta"><code>' + esc(p.configFile) + '</code> &middot; budget $' + p.spend.totalUsd.toFixed(2) + ' / $' + p.spend.capNightUsd.toFixed(0) + ' (Omega $' + p.spend.agentUsd.toFixed(2) + ', Tirion $' + p.spend.tirionUsd.toFixed(2) + ')' + cmds + '</div></div>' +
    '<div class="row">' +
      '<span class="badge ok">' + p.counts.ready + ' ready</span>' +
      '<span class="badge warn">' + p.counts.needsHuman + ' need human</span>' +
      '<span class="badge err">' + p.counts.parked + ' parked</span>' +
    '</div>';
}

function renderWorkerInspector(p) {
  const box = document.getElementById("worker-inspector");
  const w = p.workers.find((x) => x.id === S.selectedWorker);
  if (!w) { box.classList.add("hidden"); return; }
  box.classList.remove("hidden");

  const myTools = p.toolInventory.filter((t) => t.owner === w.id);
  const provTools = myTools.filter((t) => t.origin === "provided");
  const builtTools = myTools.filter((t) => t.origin === "builtin");
  const myMsgs = p.messages.filter((m) => m.from === w.id || m.to === w.id).slice(0, 5);

  const renderToolChips = (list, emptyNote) => list.length
    ? list.map((t) =>
        '<span class="origin-tag ' + (t.used ? t.origin : "standby") + '" title="' + esc(t.description) + '">' +
        esc(t.label) + ' &middot; ' + t.calls + '&times;</span>'
      ).join(" ")
    : '<span class="muted">' + esc(emptyNote) + '</span>';

  box.innerHTML =
    '<div class="card-head">' +
      '<div><h2 class="card-title"><i class="dot ' + esc(w.state) + '"></i>' + esc(w.name) + ' &mdash; ' + esc(w.roleTitle) + '</h2>' +
      '<div class="muted">Station: <strong>' + esc(w.station) + '</strong> &middot; Engine: <code>' + esc(w.model) + '</code> &middot; State: <code>' + esc(w.state) + '</code></div></div>' +
      '<button type="button" class="btn" id="close-worker-btn">Close</button>' +
    '</div>' +
    '<div class="two-col">' +
      '<div>' +
        '<p class="meta-label" style="margin:0 0 4px">What this worker is doing</p>' +
        '<div style="margin-bottom:12px">' + esc(w.currentTask) + '<div class="muted" style="margin-top:4px">&ldquo;' + esc(w.speech) + '&rdquo;</div></div>' +
        '<p class="meta-label" style="margin:0 0 6px">Tools We Provided (' + provTools.length + ')</p>' +
        '<div class="row" style="margin-bottom:12px">' + renderToolChips(provTools, "None directly provisioned") + '</div>' +
        '<p class="meta-label" style="margin:0 0 6px">Built-in / Native Tools (' + builtTools.length + ')</p>' +
        '<div class="row">' + renderToolChips(builtTools, "Uses deterministic workflow step") + '</div>' +
      '</div>' +
      '<div>' +
        '<p class="meta-label" style="margin:0 0 6px">Recent Messages (' + w.stats.messagesSent + ' sent, ' + w.stats.messagesReceived + ' received)</p>' +
        (myMsgs.map((m) =>
          '<div style="padding:6px 0;border-bottom:1px dashed var(--color-line);font-size:14px">' +
            '<code>' + esc(m.from + " → " + m.to) + '</code> <span class="badge">' + esc(m.channel) + '</span> ' +
            esc(shortText(m.summary, 95)) +
          '</div>'
        ).join("") || '<div class="muted">No messages yet.</div>') +
      '</div>' +
    '</div>';
  document.getElementById("close-worker-btn").onclick = () => { S.selectedWorker = null; renderWorkerInspector(p); renderFarmSvg(p); renderCrewGrid(p); };
}

function renderCrewGrid(p) {
  document.getElementById("crew-grid").innerHTML = p.workers.map((w) => {
    const cls = [
      "worker-card",
      S.selectedWorker === w.id ? "selected" : "",
      w.state === "toiling" ? "toiling" : w.state === "alert" ? "alert" : ""
    ].filter(Boolean).join(" ");
    const toolChip = w.currentTool
      ? '<span class="origin-tag ' + (w.currentToolOrigin === "provided" ? "provided" : "builtin") + '">' +
        esc((w.currentToolOrigin === "provided" ? "PROVIDED: " : "BUILT-IN: ") + shortText(w.currentTool, 18)) + '</span>'
      : '<span class="origin-tag standby">idle</span>';
    return '<button type="button" class="' + cls + '" data-worker-id="' + esc(w.id) + '">' +
      '<div class="worker-top"><span class="worker-name"><i class="dot ' + esc(w.state) + '"></i>' + esc(w.name) + '</span>' + toolChip + '</div>' +
      '<div class="worker-station">' + esc(w.station) + ' &middot; ' + esc(w.model) + '</div>' +
      '<div class="worker-speech">&ldquo;' + esc(shortText(w.speech, 92)) + '&rdquo;</div>' +
      '<div class="worker-stats"><span>' + w.stats.messagesSent + '&uarr; ' + w.stats.messagesReceived + '&darr; msgs</span><span>' + w.stats.toolCalls + ' tools</span>' +
      (w.stats.costUsd > 0 ? '<span>$' + w.stats.costUsd.toFixed(2) + '</span>' : '') + '</div>' +
    '</button>';
  }).join("");
}

function renderMessageCard(m) {
  const open = S.expandedMsgs.has(m.id);
  const time = m.at ? m.at.slice(11, 19) : "";
  return '<div class="msg-item ' + esc(m.channel) + '" data-msg-id="' + esc(m.id) + '">' +
    '<div class="msg-head">' +
      '<span class="msg-route"><span>' + esc(m.from) + '</span><span>&rarr;</span><span>' + esc(m.to) + '</span>' +
      '<span class="badge">' + esc(m.channel) + '</span>' +
      (m.itemPkg ? '<code>' + esc(m.itemPkg) + '</code>' : '') + '</span>' +
      '<span class="muted">' + esc(time) + (m.meta?.costUsd ? ' &middot; $' + m.meta.costUsd.toFixed(3) : '') + '</span>' +
    '</div>' +
    '<div>' + esc(m.summary) + '</div>' +
    (open && m.body ? '<div class="msg-body">' + esc(m.body) + '</div>' : '') +
  '</div>';
}

function renderFieldFeeds(p) {
  document.getElementById("field-msgs").innerHTML =
    p.messages.slice(0, 8).map(renderMessageCard).join("") || '<div class="empty">No inter-agent messages recorded yet.</div>';

  document.getElementById("field-tools").innerHTML = p.toolCalls.slice(0, 8).map((tc) =>
    '<div class="msg-item" data-jump-tools="1">' +
      '<div class="msg-head">' +
        '<span class="msg-route"><span>' + esc(tc.worker) + '</span> &middot; <code>' + esc(tc.tool) + '</code> ' + originBadge(tc.origin, tc.category) + '</span>' +
        '<span class="badge ' + toneOf(tc.status) + '">' + esc(tc.status) + '</span>' +
      '</div>' +
      '<div class="muted"><code>' + esc(shortText(tc.target, 96)) + '</code></div>' +
    '</div>'
  ).join("") || '<div class="empty">No tool swings recorded yet.</div>';
}

function renderCommsView(p) {
  document.getElementById("edge-pills").innerHTML =
    '<button type="button" class="pill ' + (!S.msgEdge ? "active" : "") + '" data-edge-filter="">All routes ' + p.messages.length + '</button>' +
    p.edges.map((ed) => {
      const key = ed.from + "->" + ed.to;
      return '<button type="button" class="pill ' + (S.msgEdge === key ? "active" : "") + '" data-edge-filter="' + esc(key) + '">' +
        esc(ed.from + " → " + ed.to) + ' (' + ed.count + ')</button>';
    }).join("");

  const channels = [
    ["all", "All"],
    ["prompt", "Prompts & Briefs"],
    ["verdict", "Verdicts & Replies"],
    ["handoff", "Maintainer Handoffs"],
    ["workflow", "Workflow Handovers"],
    ["thinking", "Tirion Thinking"],
    ["gate", "CI & Sonar Gate"],
    ["model", "Gemini LLM Turns"]
  ];
  document.getElementById("channel-pills").innerHTML = channels.map(([k, lbl]) =>
    '<button type="button" class="pill ' + (S.msgChannel === k ? "active" : "") + '" data-channel-filter="' + k + '">' + esc(lbl) + '</button>'
  ).join("");

  const q = S.msgQuery.trim().toLowerCase();
  const filtered = p.messages.filter((m) => {
    if (S.msgEdge && (m.from + "->" + m.to) !== S.msgEdge) return false;
    if (S.msgChannel !== "all" && m.channel !== S.msgChannel) return false;
    if (!q) return true;
    return [m.from, m.to, m.channel, m.itemPkg, m.summary, m.body].join(" ").toLowerCase().includes(q);
  });
  document.getElementById("comms-list").innerHTML =
    filtered.map(renderMessageCard).join("") || '<div class="empty">No messages match this filter.</div>';
}

function renderToolsView(p) {
  const ts = p.toolSummary;
  const provUnused = ts.providedTotal - ts.providedUsed;
  const builtUnused = ts.builtinTotal - ts.builtinUsed;
  document.getElementById("tools-kpis").innerHTML =
    '<div class="kpi"><span>Provided by Us</span><b>' + ts.providedCalls + ' calls</b><small>' + ts.providedUsed + ' used &middot; ' + provUnused + ' standby of ' + ts.providedTotal + ' (Omega + MCP)</small></div>' +
    '<div class="kpi"><span>Not Provided (Built-in)</span><b>' + ts.builtinCalls + ' calls</b><small>' + ts.builtinUsed + ' used &middot; ' + builtUnused + ' standby of ' + ts.builtinTotal + ' (Tirion + Omega)</small></div>' +
    '<div class="kpi"><span>Total Tool Swings</span><b>' + (ts.providedCalls + ts.builtinCalls) + '</b><small>Across ' + p.workers.length + ' workers &amp; ' + p.labourSessions.length + ' Tirion runs</small></div>' +
    '<div class="kpi"><span>Sandbox Guardrails</span><b>' + ts.denials + ' denied</b><small>Unsafe commands blocked automatically at night</small></div>';

  const origins = [
    ["all", "All Tools (" + p.toolInventory.length + ")"],
    ["provided", "Provided by Us (" + ts.providedTotal + ")"],
    ["builtin", "Not Provided · Built-in (" + ts.builtinTotal + ")"]
  ];
  document.getElementById("tool-origin-pills").innerHTML = origins.map(([k, lbl]) =>
    '<button type="button" class="pill ' + (S.toolOrigin === k ? "active" : "") + '" data-tool-origin="' + k + '">' + esc(lbl) + '</button>'
  ).join("");

  const usedFilters = [
    ["all", "Used & Unused"],
    ["used", "Used (" + (ts.providedUsed + ts.builtinUsed) + ")"],
    ["unused", "Unused / Standby (" + (provUnused + builtUnused) + ")"]
  ];
  document.getElementById("tool-used-pills").innerHTML = usedFilters.map(([k, lbl]) =>
    '<button type="button" class="pill ' + (S.toolUsed === k ? "active" : "") + '" data-tool-used="' + k + '">' + esc(lbl) + '</button>'
  ).join("");

  const q = S.toolQuery.trim().toLowerCase();
  const invFiltered = p.toolInventory.filter((t) => {
    if (S.toolOrigin !== "all" && t.origin !== S.toolOrigin) return false;
    if (S.toolUsed === "used" && !t.used) return false;
    if (S.toolUsed === "unused" && t.used) return false;
    if (!q) return true;
    return [t.name, t.label, t.owner, t.description, t.lastTarget].join(" ").toLowerCase().includes(q);
  });

  document.getElementById("tool-rack-grid").innerHTML = invFiltered.map((t) => {
    const cls = t.used ? (t.origin === "provided" ? "used-provided" : "used-builtin") : "unused";
    const usageTag = t.used
      ? '<span class="badge ok">USED &middot; ' + t.calls + '&times;</span>'
      : '<span class="origin-tag standby">STANDBY &middot; 0&times;</span>';
    return '<div class="tool-card ' + cls + '">' +
      '<div class="row" style="justify-content:space-between"><code>' + esc(t.label) + '</code>' + usageTag + '</div>' +
      '<div class="row">' + originBadge(t.origin, t.category) + '<span class="badge">wielded by ' + esc(t.owner) + '</span>' +
        (t.denials ? '<span class="badge err">' + t.denials + ' denied</span>' : '') +
        (t.errors ? '<span class="badge warn">' + t.errors + ' err</span>' : '') +
      '</div>' +
      '<div class="muted">' + esc(t.description) + '</div>' +
      (t.lastTarget ? '<div class="muted" style="font-family:var(--font-mono);font-size:12px">Last: ' + esc(shortText(t.lastTarget, 74)) + (t.avgDurationMs ? ' (' + t.avgDurationMs + 'ms avg)' : '') + '</div>' : '') +
    '</div>';
  }).join("") || '<div class="empty">No tools match this filter.</div>';

  const callsFiltered = p.toolCalls.filter((c) => {
    if (S.toolOrigin !== "all" && c.origin !== S.toolOrigin) return false;
    if (!q) return true;
    return [c.tool, c.worker, c.target, c.itemPkg, c.detail].join(" ").toLowerCase().includes(q);
  });

  document.getElementById("tool-calls-tbody").innerHTML = callsFiltered.slice(0, 140).map((c) => {
    const open = S.expandedCalls.has(c.id);
    const dur = typeof c.durationMs === "number" ? (c.durationMs >= 1000 ? (c.durationMs / 1000).toFixed(1) + "s" : c.durationMs + "ms") : "–";
    const row = '<tr class="clickable ' + (open ? "selected" : "") + '" data-call-id="' + esc(c.id) + '">' +
      '<td><code>' + esc(c.at ? c.at.slice(11, 19) : "") + '</code></td>' +
      '<td>' + esc(c.worker) + '</td>' +
      '<td><code>' + esc(c.tool) + '</code></td>' +
      '<td>' + originBadge(c.origin, c.category) + '</td>' +
      '<td><code>' + esc(shortText(c.target, 84)) + '</code></td>' +
      '<td><span class="badge ' + toneOf(c.status) + '">' + esc(c.status) + '</span></td>' +
      '<td>' + esc(dur) + '</td></tr>';
    const detail = open && c.detail
      ? '<tr><td colspan="7" style="background:var(--color-wash)"><pre style="margin:0;white-space:pre-wrap;font-size:12.5px">' + esc(c.detail) + '</pre></td></tr>'
      : '';
    return row + detail;
  }).join("") || '<tr><td colspan="7" class="empty">No tool calls match this filter.</td></tr>';
}

function renderForgeView(p) {
  document.getElementById("forge-tbody").innerHTML = p.labourSessions.map((s) =>
    '<tr>' +
      '<td><code>' + esc(s.sessionId.slice(0, 20)) + '</code><div class="muted">' + esc(s.startedAt.slice(11, 19)) + '</div></td>' +
      '<td><span class="badge">' + esc(s.jobKind) + '</span> <code>--mode ' + esc(s.mode) + '</code></td>' +
      '<td><code>' + esc(s.itemPkg || s.branch || "target") + '</code></td>' +
      '<td><span class="origin-tag provided">' + s.providedToolCalls + ' P</span> <span class="origin-tag builtin">' + s.builtinToolCalls + ' B</span>' +
        (s.denials ? ' <span class="badge err">' + s.denials + ' denied</span>' : '') + '</td>' +
      '<td>$' + s.costUsd.toFixed(3) + '</td>' +
      '<td>' + (s.durationMs / 1000).toFixed(1) + 's</td>' +
      '<td><span class="badge ' + toneOf(s.status) + '">' + esc(s.status) + '</span></td>' +
      '<td>' + (s.latestThought ? '<div class="muted"><em>Thought:</em> ' + esc(s.latestThought) + '</div>' : '') +
        '<div>' + esc(s.verdictExcerpt) + '</div></td>' +
    '</tr>'
  ).join("") || '<tr><td colspan="8" class="empty">No headless Tirion sessions recorded for this target yet.</td></tr>';
}

function setView(v) {
  S.view = v;
  document.querySelectorAll(".subtab").forEach((b) => b.classList.toggle("active", b.getAttribute("data-view") === v));
  ["field", "comms", "tools", "forge"].forEach((n) => {
    document.getElementById("view-" + n).classList.toggle("hidden", n !== v);
  });
  render();
}

function stopReplayTimer() {
  if (S.replayTimer) { clearInterval(S.replayTimer); S.replayTimer = null; }
  S.replayPlaying = false;
}

function startReplayTimer() {
  stopReplayTimer();
  const p = currentProject();
  if (!p) return;
  const frames = buildReplayFrames(p);
  if (!frames.length) return;
  S.replayPlaying = true;
  S.replayTimer = setInterval(() => {
    const cur = currentProject();
    const list = cur ? buildReplayFrames(cur) : [];
    if (!list.length) { stopReplayTimer(); render(); return; }
    if (S.replayIndex >= list.length - 1) S.replayIndex = 0;
    else S.replayIndex += 1;
    render();
  }, Math.max(300, Math.round(1200 / S.replaySpeed)));
}

function setMode(mode) {
  S.mode = mode;
  document.getElementById("live-mode-btn").classList.toggle("active-mode", mode === "live");
  document.getElementById("replay-mode-btn").classList.toggle("active-mode", mode === "replay");
  document.getElementById("replay-bar").classList.toggle("hidden", mode !== "replay");
  if (mode === "replay") {
    S.replayIndex = 0;
    startReplayTimer();
  } else {
    stopReplayTimer();
  }
  render();
}

function syncReplayBar(p) {
  if (S.mode !== "replay") return;
  const frames = buildReplayFrames(p);
  const slider = document.getElementById("rp-slider");
  slider.max = String(Math.max(0, frames.length - 1));
  slider.value = String(Math.min(S.replayIndex, Math.max(0, frames.length - 1)));
  document.getElementById("rp-play").textContent = S.replayPlaying ? "Pause" : "Play";
  document.getElementById("rp-speed").textContent = S.replaySpeed + "×";
  const f = frames[S.replayIndex];
  document.getElementById("rp-caption").textContent = frames.length
    ? ("Step " + (S.replayIndex + 1) + " / " + frames.length + (f?.at ? " · " + f.at.slice(11, 19) : ""))
    : "No recorded steps";
}

function render() {
  if (!S.data) return;
  if (!S.selectedConfig && S.data.projects.length) {
    const running = S.data.projects.find((p) => p.status === "running");
    S.selectedConfig = (running || S.data.projects[0]).configFile;
  }
  renderSidebar();
  const p = currentProject();
  if (!p) return;
  renderHeader(p);
  syncReplayBar(p);
  if (S.view === "field") {
    renderFarmSvg(p);
    renderWorkerInspector(p);
    renderCrewGrid(p);
    renderFieldFeeds(p);
  } else if (S.view === "comms") {
    renderCommsView(p);
  } else if (S.view === "tools") {
    renderToolsView(p);
  } else if (S.view === "forge") {
    renderForgeView(p);
  }
}

document.addEventListener("click", (e) => {
  const repoBtn = e.target.closest("[data-repo-config]");
  if (repoBtn) { S.selectedConfig = repoBtn.getAttribute("data-repo-config"); S.selectedWorker = null; S.replayIndex = 0; render(); return; }
  const viewBtn = e.target.closest("[data-view]");
  if (viewBtn) { setView(viewBtn.getAttribute("data-view")); return; }
  const workerEl = e.target.closest("[data-worker-id]");
  if (workerEl) {
    const id = workerEl.getAttribute("data-worker-id");
    S.selectedWorker = S.selectedWorker === id ? null : id;
    render();
    return;
  }
  const msgEl = e.target.closest("[data-msg-id]");
  if (msgEl) {
    const id = msgEl.getAttribute("data-msg-id");
    if (S.expandedMsgs.has(id)) S.expandedMsgs.delete(id); else S.expandedMsgs.add(id);
    render();
    return;
  }
  if (e.target.closest("[data-jump-tools]")) { setView("tools"); return; }
  const edgeBtn = e.target.closest("[data-edge-filter]");
  if (edgeBtn) { S.msgEdge = edgeBtn.getAttribute("data-edge-filter") || null; renderCommsView(currentProject()); return; }
  const chanBtn = e.target.closest("[data-channel-filter]");
  if (chanBtn) { S.msgChannel = chanBtn.getAttribute("data-channel-filter"); renderCommsView(currentProject()); return; }
  const origBtn = e.target.closest("[data-tool-origin]");
  if (origBtn) { S.toolOrigin = origBtn.getAttribute("data-tool-origin"); renderToolsView(currentProject()); return; }
  const usedBtn = e.target.closest("[data-tool-used]");
  if (usedBtn) { S.toolUsed = usedBtn.getAttribute("data-tool-used"); renderToolsView(currentProject()); return; }
  const callRow = e.target.closest("[data-call-id]");
  if (callRow) {
    const id = callRow.getAttribute("data-call-id");
    if (S.expandedCalls.has(id)) S.expandedCalls.delete(id); else S.expandedCalls.add(id);
    renderToolsView(currentProject());
  }
});

document.getElementById("live-mode-btn").addEventListener("click", () => setMode("live"));
document.getElementById("replay-mode-btn").addEventListener("click", () => setMode("replay"));
document.getElementById("refresh-btn").addEventListener("click", () => pollNow());
document.getElementById("rp-play").addEventListener("click", () => {
  if (S.replayPlaying) { stopReplayTimer(); render(); } else startReplayTimer();
});
document.getElementById("rp-prev").addEventListener("click", () => { stopReplayTimer(); S.replayIndex = Math.max(0, S.replayIndex - 1); render(); });
document.getElementById("rp-next").addEventListener("click", () => {
  stopReplayTimer();
  const p = currentProject();
  const max = p ? Math.max(0, buildReplayFrames(p).length - 1) : 0;
  S.replayIndex = Math.min(max, S.replayIndex + 1);
  render();
});
document.getElementById("rp-speed").addEventListener("click", () => {
  S.replaySpeed = S.replaySpeed === 1 ? 2 : S.replaySpeed === 2 ? 4 : 1;
  if (S.replayPlaying) startReplayTimer(); else render();
});
document.getElementById("rp-slider").addEventListener("input", (e) => {
  stopReplayTimer();
  S.replayIndex = Number(e.target.value) || 0;
  render();
});
document.getElementById("msg-search").addEventListener("input", (e) => { S.msgQuery = e.target.value; renderCommsView(currentProject()); });
document.getElementById("tool-search").addEventListener("input", (e) => { S.toolQuery = e.target.value; renderToolsView(currentProject()); });

document.addEventListener("keydown", (e) => {
  if (e.target.matches("input,textarea")) {
    if (e.key === "Escape") e.target.blur();
    return;
  }
  if (e.key === "1") setView("field");
  else if (e.key === "2") setView("comms");
  else if (e.key === "3") setView("tools");
  else if (e.key === "4") setView("forge");
  else if (e.key === "/") {
    e.preventDefault();
    if (S.view === "tools") document.getElementById("tool-search").focus();
    else { setView("comms"); document.getElementById("msg-search").focus(); }
  } else if (e.key === " ") {
    e.preventDefault();
    if (S.mode !== "replay") setMode("replay");
    else if (S.replayPlaying) { stopReplayTimer(); render(); }
    else startReplayTimer();
  } else if (e.key === "Escape") {
    S.selectedWorker = null;
    render();
  }
});

async function pollNow() {
  try {
    const res = await fetch("/api/farm");
    S.data = await res.json();
    const pill = document.getElementById("live-pill");
    pill.className = "badge ok";
    pill.textContent = (S.mode === "replay" ? "replay · " : "live · ") + new Date(S.data.generatedAt).toLocaleTimeString();
    render();
  } catch {
    const pill = document.getElementById("live-pill");
    pill.className = "badge err";
    pill.textContent = "offline";
  }
}

pollNow();
setInterval(() => { if (S.mode === "live") pollNow(); }, 1500);
</script>



</body>
</html>`;
}
