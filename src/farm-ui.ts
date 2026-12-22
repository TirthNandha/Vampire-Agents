/**
 * Clean Friends × real Omega Crew tab embedded directly into the main Vampire Agents dashboard
 * (src/dashboard.ts). Preserves 100% of the existing Doodle UI & design tokens while drawing the
 * six Friends characters from src/report/friends.ts as the six real Omega runtime entities, with
 * live SSE log tracking, whole-log Replay mode, and real SVG packet-transfer animations.
 */

export const CREW_CSS = `
  .perk-stage{border:1.5px dashed var(--color-line);border-radius:var(--radius-doodle);background:var(--color-surface);overflow:hidden;padding:var(--space-8)}
  .perk-svg{display:block;width:100%;height:auto;user-select:none}
  .friend-node{cursor:pointer}
  .friend-node:hover .friend-ring{stroke:var(--color-primary);stroke-width:2.4}
  .friend-node.selected .friend-ring{stroke:var(--color-secondary);stroke-width:2.8;stroke-dasharray:none}
  .trail-active{stroke-dasharray:6 5;animation:perk-march .9s linear infinite}
  @keyframes perk-march{to{stroke-dashoffset:-22}}
  .origin-tag{display:inline-flex;align-items:center;padding:0 var(--space-8);border-radius:var(--radius-pill);font:var(--text-14)/1.6 var(--font-mono);border:1.5px solid var(--color-line);white-space:nowrap}
  .origin-tag.provided{background:var(--color-success-soft);border-color:var(--color-success);color:var(--color-success-text)}
  .origin-tag.builtin{background:var(--color-primary-soft);border-color:var(--color-primary);color:var(--color-secondary)}
  .crew-table td.reason{overflow-wrap:anywhere;word-break:break-word;max-width:420px}
  .agent-cell strong{display:block;color:var(--color-secondary);background:none}
  .agent-cell code{font-size:12px;color:var(--color-muted)}
  .btn.active-mode{background:var(--color-success-soft);border-color:var(--color-success);color:var(--color-success-text)}
  .live-bar,.replay-bar{display:grid;gap:var(--space-8);padding:var(--space-12) var(--space-16);margin-bottom:var(--space-16);background:var(--color-wash);border:1.5px dashed var(--color-line);border-radius:var(--radius-doodle)}
  .replay-bar{border-color:var(--color-ink)}
  .live-bar-row,.replay-controls{display:flex;align-items:center;justify-content:space-between;gap:var(--space-12);flex-wrap:wrap}
  .replay-slider{flex:1;min-width:180px;accent-color:var(--color-secondary)}
  .log-readout{font:13px/1.5 var(--font-mono);color:var(--color-secondary);overflow-wrap:anywhere}
  .log-readout .raw{display:block;color:var(--color-muted);font-size:12px;margin-top:2px}
`;

export const CREW_VIEW_HTML = `
    <div id="view-crew" class="hidden">
      <div class="card" style="margin-bottom:var(--space-24)">
        <div class="card-head">
          <div>
            <h2 class="card-title">Central Perk &middot; Real Omega Crew</h2>
            <span class="muted">Click any Friend to inspect their Omega role, tools &amp; handoffs &middot; <kbd>Space</kbd> replay/pause</span>
          </div>
          <div class="row">
            <button type="button" class="btn active-mode" id="crew-live-btn">&#9679; Live Watch</button>
            <button type="button" class="btn" id="crew-replay-btn">&#9654; Replay Shift</button>
          </div>
        </div>

        <div id="crew-live-bar" class="live-bar">
          <div class="live-bar-row">
            <div class="row" style="align-items:center">
              <span id="crew-live-badge" class="badge">live logs</span>
              <span id="crew-live-summary" class="log-readout"></span>
            </div>
            <span id="crew-live-total" class="muted nowrap"></span>
          </div>
          <code id="crew-live-raw" class="muted" style="font-size:12px;overflow-wrap:anywhere"></code>
        </div>

        <div id="crew-replay-bar" class="replay-bar hidden">
          <div class="replay-controls">
            <div class="row">
              <button type="button" class="btn" id="rp-prev" title="Previous log step">&larr;</button>
              <button type="button" class="btn primary" id="rp-play">Pause</button>
              <button type="button" class="btn" id="rp-next" title="Next log step">&rarr;</button>
              <button type="button" class="btn" id="rp-speed">1&times;</button>
            </div>
            <input type="range" id="rp-slider" class="replay-slider" min="0" max="0" value="0" aria-label="Replay whole night logs">
            <span id="rp-caption" class="muted nowrap">Step 0 / 0</span>
          </div>
          <div id="rp-summary" class="log-readout"></div>
        </div>

        <div id="crew-stage-box" class="perk-stage"></div>
        <div id="crew-inspector" class="hidden" style="margin-top:var(--space-16);padding-top:var(--space-16);border-top:1.5px dashed var(--color-line)"></div>
      </div>

      <div class="card" style="margin-bottom:var(--space-24)">
        <div class="card-head">
          <h2 class="card-title">Agent handoffs &amp; messages</h2>
          <span id="crew-msg-count" class="muted"></span>
        </div>
        <div class="toolbar">
          <div id="crew-edge-pills" class="pills"></div>
          <input id="crew-msg-search" class="search" type="search" placeholder="Filter messages or packages" aria-label="Filter messages" autocomplete="off">
        </div>
        <div class="scroll">
          <table class="crew-table">
            <thead><tr><th>Time</th><th>From &rarr; To</th><th>Channel</th><th>Package</th><th>Summary</th></tr></thead>
            <tbody id="crew-msg-tbody"></tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Tools &mdash; Provided vs Built-in</h2>
          <span id="crew-tool-summary" class="muted"></span>
        </div>
        <div class="toolbar">
          <div id="crew-tool-pills" class="pills"></div>
          <input id="crew-tool-search" class="search" type="search" placeholder="Filter tools or targets" aria-label="Filter tools" autocomplete="off">
        </div>
        <div class="scroll">
          <table class="crew-table">
            <thead><tr><th>Tool</th><th>Origin</th><th>Agent</th><th>Calls</th><th>Status</th><th>Target / Purpose</th></tr></thead>
            <tbody id="crew-tools-tbody"></tbody>
          </table>
        </div>
      </div>
    </div>`;

export const CREW_CLIENT_JS = `
const FRIEND_HAIR = {
  rachel: { color: "#B98552", back: "M-16,-4 Q-18,-21 0,-20 Q18,-21 16,-4 Q19,10 24,22 Q17,19 14,25 Q12,15 12,6 L-12,6 Q-12,15 -14,25 Q-17,19 -24,22 Q-19,10 -16,-4Z", top: "M-15,-3 Q-13,-19 2,-19 Q16,-18 15,-2 Q5,-13 -15,-3Z" },
  monica: { color: "#2E2420", back: "M-17,-4 Q-18,-21 0,-20 Q18,-21 17,-4 L18,13 L10,13 L12,0 L-12,0 L-10,13 L-18,13Z", top: "M-15,-4 Q-14,-19 0,-19 Q14,-19 15,-4 Q8,-9 0,-7 Q-8,-9 -15,-4Z" },
  phoebe: { color: "#E8C766", back: "M-16,-4 Q-18,-21 0,-20 Q18,-21 16,-4 Q21,8 17,18 Q22,27 17,38 L12,38 Q13,24 12,8 L-12,8 Q-13,24 -12,38 L-17,38 Q-22,27 -17,18 Q-21,8 -16,-4Z", top: "M-15,-3 Q-12,-19 0,-19 Q12,-19 15,-3 Q4,-11 -15,-3Z" },
  ross: { color: "#4A3426", top: "M-15,-2 Q-16,-19 0,-18 Q16,-19 15,-3 Q8,-11 0,-10 Q-8,-11 -15,-2Z" },
  chandler: { color: "#7A5536", top: "M-15,-1 Q-16,-19 0,-18 Q16,-19 15,-2 Q10,-9 -3,-11 Q-9,-8 -15,-1Z" },
  joey: { color: "#231A15", top: "M-15,-3 L-14,-12 L-9,-10 L-7,-19 L-2,-13 L2,-21 L5,-13 L10,-18 L11,-10 L15,-12 L15,-3 Q0,-10 -15,-3Z" }
};

const FRIEND_POS = {
  "night-shift":      { x: 190, y: 98,  row: 0 },
  "triage":           { x: 540, y: 98,  row: 0 },
  "maintainer":       { x: 890, y: 98,  row: 0 },
  "night-shift-item": { x: 190, y: 416, row: 1 },
  "tirion":           { x: 540, y: 416, row: 1 },
  "reporter":         { x: 890, y: 416, row: 1 }
};

const FRIEND_NAMES = {
  "night-shift": "Phoebe",
  "triage": "Ross",
  "maintainer": "Rachel",
  "night-shift-item": "Monica",
  "tirion": "Joey",
  "reporter": "Chandler"
};

function wrapSpeech(text, maxChars) {
  const clean = String(text || "").replace(/\\s+/g, " ").trim();
  if (!clean) return [""];
  const words = clean.split(" ");
  const lines = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? cur + " " + w : w;
    if (next.length <= maxChars) {
      cur = next;
    } else {
      if (cur) lines.push(cur);
      cur = w.length > maxChars ? w.slice(0, maxChars - 1) + "…" : w;
      if (lines.length === 2) break;
    }
  }
  if (cur && lines.length < 2) lines.push(cur);
  else if (cur && lines.length === 2) {
    const last = lines[1];
    lines[1] = (last.length >= maxChars - 1 ? last.slice(0, maxChars - 2) : last) + "…";
  }
  return lines;
}

function friendPropSvg(prop, suspects) {
  if (prop === "board") {
    return '<g transform="translate(24 -28)" stroke="#1F2937" stroke-width="1.6">' +
      '<rect x="0" y="0" width="52" height="36" rx="2" fill="#fff"/>' +
      '<path d="M10,36 L5,84 M42,36 L47,84" fill="none"/>' +
      '<path d="M6,8 h16 M6,13 h11" stroke-width="1.3"/>' +
      '<text x="31" y="27" text-anchor="middle" stroke="none" font-family="Delius Swash Caps, sans-serif" font-size="18" fill="#DC2626">' + esc(suspects) + '</text>' +
    '</g>';
  }
  if (prop === "sandwich") return '<path d="M-12,-3 L12,-3 L9,-9 L-9,-9Z" fill="#F2C879" stroke="#1F2937" stroke-width="1.5"/><path d="M-13,-2 q3,3 6,0 q3,3 6,0 q3,3 6,0 q3,3 6,0" stroke="#16A34A" fill="none" stroke-width="1.5"/><rect x="-12" y="1" width="24" height="4" rx="2" fill="#F2C879" stroke="#1F2937" stroke-width="1.5"/>';
  if (prop === "spray") return '<rect x="-4" y="-5" width="9" height="14" rx="2" fill="#9BD3EC" stroke="#1F2937" stroke-width="1.5"/><path d="M-2,-5 v-5 h7 l3,2" fill="none" stroke="#1F2937" stroke-width="1.5"/><path d="M11,-11 h2 M13,-8 h2" stroke="#49B6E5" stroke-width="1.5"/>';
  if (prop === "mug") return '<path d="M-6,-8 h12 v10 q0,4 -4,4 h-4 q-4,0 -4,-4z" fill="#fff" stroke="#1F2937" stroke-width="1.5"/><path d="M6,-4 q4,0 4,3 q0,4 -4,3" fill="none" stroke="#1F2937" stroke-width="1.5"/>';
  if (prop === "guitar") return '<path d="M5,-9 L26,-22" stroke="#1F2937" stroke-width="2.3"/><ellipse cx="0" cy="0" rx="10" ry="8" fill="#D9A066" stroke="#1F2937" stroke-width="1.5" transform="rotate(-28)"/><circle cx="-2" cy="1" r="2.2" fill="#1F2937"/>';
  if (prop === "plug") return '<rect x="-7" y="-5" width="13" height="10" rx="2" fill="#fff" stroke="#1F2937" stroke-width="1.5"/><path d="M-12,-2 h5 M-12,2 h5" stroke="#1F2937" stroke-width="1.5"/><path d="M8,-6 l-4,6 h4 l-4,7" fill="none" stroke="#D97706" stroke-width="1.6"/>';
  if (prop === "laptop") return '<rect x="-11" y="-15" width="22" height="14" rx="2" fill="#fff" stroke="#1F2937" stroke-width="1.5"/><path d="M-14,-1 h28 l-2,3 h-24z" fill="#E5E7EB" stroke="#1F2937" stroke-width="1.4"/>';
  return '<rect x="-8" y="-11" width="16" height="19" rx="1" fill="#fff" stroke="#1F2937" stroke-width="1.5"/><path d="M-5,-6 h10 M-5,-2 h10 M-5,2 h6" stroke="#1F2937" stroke-width="1.3"/>';
}

function drawFriendSvg(w, selected, suspects) {
  const pos = FRIEND_POS[w.id];
  if (!pos) return "";
  const hair = FRIEND_HAIR[w.friend] || FRIEND_HAIR.ross;
  const active = w.state === "toiling" || w.state === "communicating";
  const ringStroke = w.state === "toiling" ? "#16A34A" : w.state === "communicating" ? "#49B6E5" : w.state === "alert" || w.state === "waiting" ? "#D97706" : "#CBD5E1";
  const ringFill = w.state === "toiling" ? "#DCFCE7" : w.state === "communicating" ? "#E8F6FC" : w.state === "alert" || w.state === "waiting" ? "#FEF3C7" : "#F7F9FB";
  const mouth = w.state === "alert"
    ? '<path d="M-4,8 Q0,4 4,8" fill="none" stroke="#1F2937" stroke-width="1.6"/>'
    : w.friend === "chandler"
      ? '<path d="M-3,7 Q3,9 6,4" fill="none" stroke="#1F2937" stroke-width="1.6"/>'
      : '<path d="M-5,6 Q0,11 5,6" fill="none" stroke="#1F2937" stroke-width="1.6"/>';
  const vest = w.friend === "chandler"
    ? '<path d="M-8,20 L8,20 L6,47 L-6,47Z" fill="#6B7FA3" fill-opacity=".84" stroke="#1F2937" stroke-width="1.4"/><path d="M-4,20 L0,28 L4,20" fill="#fff"/>'
    : '';
  const rightArm = w.prop === "board" ? "M0,25 L34,18" : "M0,25 L28,34";
  const propTx = w.prop === "board" ? "translate(20 18)" : "translate(32 34)";
  const lines = wrapSpeech(w.speech, 40);
  const tspans = lines.length === 1
    ? '<tspan x="0" y="-45">' + esc(lines[0]) + '</tspan>'
    : '<tspan x="0" y="-53">' + esc(lines[0]) + '</tspan><tspan x="0" y="-37">' + esc(lines[1]) + '</tspan>';
  const activeToolChip = active && w.currentTool
    ? '<g transform="translate(0 83)">' +
        '<rect x="-56" y="-8" width="112" height="16" rx="8" fill="' + (w.currentToolOrigin === "provided" ? "#DCFCE7" : "#E8F6FC") + '" stroke="' + (w.currentToolOrigin === "provided" ? "#16A34A" : "#263D5B") + '" stroke-width="1.3"/>' +
        '<text x="0" y="3" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="9.5" fill="#111827">' +
        esc((w.currentToolOrigin === "provided" ? "[P] " : "[B] ") + String(w.currentTool).slice(0, 14)) + '</text>' +
      '</g>'
    : '';

  return '<g class="friend-node ' + (selected ? "selected" : "") + '" transform="translate(' + pos.x + ' ' + pos.y + ')" data-crew-worker="' + esc(w.id) + '" role="button" tabindex="0" aria-label="' + esc(w.name + " (" + w.id + ")") + '">' +
    '<ellipse class="friend-ring" cx="0" cy="76" rx="54" ry="11" fill="' + ringFill + '" stroke="' + ringStroke + '" stroke-width="' + (active ? "2.5" : "1.6") + '" stroke-dasharray="' + (active ? "none" : "5 4") + '"/>' +
    (hair.back ? '<path d="' + hair.back + '" fill="' + hair.color + '" fill-opacity=".88"/>' : '') +
    '<g stroke="#1F2937" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M0,15 L0,50 M0,50 L-10,76 l-6,0 M0,50 L10,76 l6,0" fill="none"/>' +
      vest +
      '<path d="M0,25 L-16,42 ' + rightArm + '" fill="none"/>' +
    '</g>' +
    '<circle r="15" fill="#fff" stroke="#1F2937" stroke-width="2"/>' +
    '<path d="' + hair.top + '" fill="' + hair.color + '" fill-opacity=".92"/>' +
    '<circle cx="-4" cy="-1" r="1.5" fill="#1F2937"/><circle cx="4" cy="-1" r="1.5" fill="#1F2937"/>' +
    '<path d="M1,1 q2,2.5 0,4.5" fill="none" stroke="#1F2937" stroke-width="1.3"/>' +
    mouth +
    '<g transform="' + propTx + '">' + friendPropSvg(w.prop, suspects) + '</g>' +
    activeToolChip +
    '<text x="0" y="106" text-anchor="middle" font-family="Delius Swash Caps, Delius, sans-serif" font-size="15" fill="#263D5B">' + esc(w.name) + '</text>' +
    '<text x="0" y="122" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="11" fill="#4B5563">' + esc(w.id) + '</text>' +
    '<rect x="-148" y="-71" width="296" height="44" rx="10" fill="#FFFFFF" stroke="#263D5B" stroke-width="1.5"/>' +
    '<path d="M-5,-27 L0,-20 L5,-27" fill="#FFFFFF" stroke="#263D5B" stroke-width="1.5"/>' +
    '<path d="M-4.2,-27 H4.2" stroke="#FFFFFF" stroke-width="2"/>' +
    '<text text-anchor="middle" font-family="Delius, sans-serif" font-size="11.5" fill="#111827">' + tspans + '</text>' +
  '</g>';
}

function edgeCurve(fromId, toId) {
  const a = FRIEND_POS[fromId];
  const b = FRIEND_POS[toId];
  if (!a || !b || fromId === toId) return "";
  if (a.row === 0 && b.row === 0) {
    const ay = a.y + 128;
    const by = b.y + 128;
    const cy = Math.abs(a.x - b.x) > 400 ? 258 : 244;
    return "M" + a.x + "," + ay + " Q" + Math.round((a.x + b.x) / 2) + "," + cy + " " + b.x + "," + by;
  }
  if (a.row === 1 && b.row === 1) {
    const ay = a.y - 76;
    const by = b.y - 76;
    const cy = Math.abs(a.x - b.x) > 400 ? 314 : 326;
    return "M" + a.x + "," + ay + " Q" + Math.round((a.x + b.x) / 2) + "," + cy + " " + b.x + "," + by;
  }
  const top = a.row === 0 ? a : b;
  const bot = a.row === 0 ? b : a;
  const ty = top.y + 128;
  const by = bot.y - 76;
  const cx = top.x === bot.x ? (top.x === 540 ? 430 : top.x + 28) : Math.round((top.x + bot.x) / 2);
  return a.row === 0
    ? "M" + a.x + "," + ty + " Q" + cx + ",284 " + b.x + "," + by
    : "M" + a.x + "," + by + " Q" + cx + ",284 " + b.x + "," + ty;
}

function packetTransferSvg(pathD, channel, tagText, durSec, repeat) {
  if (!pathD) return "";
  const fill = channel === "handoff" ? "#FEF3C7" : (channel === "verdict" || channel === "gate") ? "#DCFCE7" : "#E8F6FC";
  const stroke = channel === "handoff" ? "#D97706" : (channel === "verdict" || channel === "gate") ? "#16A34A" : "#263D5B";
  const tag = String(tagText || channel || "LOG").slice(0, 12).toUpperCase();
  return '<g class="flying-packet">' +
    '<rect x="-13" y="-9" width="26" height="18" rx="3.5" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.8"/>' +
    '<path d="M-12,-8 L0,2 L12,-8" fill="none" stroke="' + stroke + '" stroke-width="1.5"/>' +
    '<rect x="-26" y="-25" width="52" height="13" rx="6.5" fill="#FFFFFF" stroke="' + stroke + '" stroke-width="1.2"/>' +
    '<text x="0" y="-15.5" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" fill="#111827">' + esc(tag) + '</text>' +
    '<animateMotion dur="' + durSec + 's" repeatCount="' + repeat + '" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="0.25 0.1 0.25 1" path="' + pathD + '"/>' +
  '</g>';
}

function getCrewTimeline(crew) {
  return Array.isArray(crew?.timeline) ? crew.timeline : [];
}

function stopCrewReplayTimer() {
  if (S.replayTimer) {
    clearInterval(S.replayTimer);
    S.replayTimer = null;
  }
  S.replayPlaying = false;
}

function startCrewReplayTimer() {
  stopCrewReplayTimer();
  const p = currentProject();
  const frames = getCrewTimeline(p?.crew);
  if (!frames.length) return;
  S.replayPlaying = true;
  S.replayTimer = setInterval(() => {
    const cur = currentProject();
    const list = getCrewTimeline(cur?.crew);
    if (!list.length) { stopCrewReplayTimer(); renderCrew(cur); return; }
    S.replayIndex = S.replayIndex >= list.length - 1 ? 0 : S.replayIndex + 1;
    renderCrew(cur);
  }, Math.max(320, Math.round(1350 / S.replaySpeed)));
}

function setCrewMode(mode) {
  S.crewMode = mode;
  S._stageSig = null;
  document.getElementById("crew-live-btn").classList.toggle("active-mode", mode === "live");
  document.getElementById("crew-replay-btn").classList.toggle("active-mode", mode === "replay");
  document.getElementById("crew-live-bar").classList.toggle("hidden", mode !== "live");
  document.getElementById("crew-replay-bar").classList.toggle("hidden", mode !== "replay");
  if (mode === "replay") {
    S.replayIndex = 0;
    startCrewReplayTimer();
  } else {
    stopCrewReplayTimer();
  }
  renderCrew(currentProject());
}

function renderCrew(p) {
  const crew = p?.crew;
  if (!crew) return;

  const timeline = getCrewTimeline(crew);
  const latestLog = timeline.length ? timeline[timeline.length - 1] : null;
  const isReplay = S.crewMode === "replay";

  // Track genuine newly-arrived live log lines so Live Watch triggers a real packet burst on arrival
  if (!S._liveTailByCfg) S._liveTailByCfg = {};
  const prevTail = S._liveTailByCfg[p.configFile];
  if (latestLog) {
    if (prevTail && prevTail !== latestLog.id) {
      S._liveBurstUntil = Date.now() + 2400;
      S._liveBurstId = latestLog.id;
      setTimeout(() => { if (S.crewMode === "live" && S.view === "crew") renderCrew(currentProject()); }, 2500);
    }
    S._liveTailByCfg[p.configFile] = latestLog.id;
  }
  const hasLiveBurst = Boolean(S._liveBurstUntil && Date.now() < S._liveBurstUntil);
  const isLiveActive = p.status === "running" || hasLiveBurst;

  if (!isReplay) {
    const liveBadge = document.getElementById("crew-live-badge");
    liveBadge.className = "badge " + (p.status === "running" ? "ok" : p.status === "interrupted" ? "warn" : "");
    liveBadge.textContent = p.status === "running" ? "live stream · active" : ("live watch · " + p.status);
    document.getElementById("crew-live-total").textContent = timeline.length + " log steps recorded";
    if (latestLog) {
      const routeTxt = (FRIEND_NAMES[latestLog.from] || latestLog.from) + (latestLog.to ? " → " + (FRIEND_NAMES[latestLog.to] || latestLog.to) : "");
      document.getElementById("crew-live-summary").textContent = routeTxt + " — " + latestLog.summary;
      document.getElementById("crew-live-raw").textContent = latestLog.rawLog;
    } else {
      document.getElementById("crew-live-summary").textContent = "Waiting for live run logs in " + p.runsDir + "/";
      document.getElementById("crew-live-raw").textContent = "";
    }
  } else {
    const maxIdx = Math.max(0, timeline.length - 1);
    const clamped = Math.min(S.replayIndex, maxIdx);
    const frame = timeline.length ? timeline[clamped] : null;
    const slider = document.getElementById("rp-slider");
    slider.max = String(maxIdx);
    slider.value = String(clamped);
    document.getElementById("rp-play").textContent = S.replayPlaying ? "Pause" : "Play";
    document.getElementById("rp-speed").textContent = S.replaySpeed + "×";
    document.getElementById("rp-caption").textContent = timeline.length
      ? ("Step " + (clamped + 1) + " / " + timeline.length + (frame?.at ? " · " + frame.at.slice(11, 19) : ""))
      : "0 steps";
    document.getElementById("rp-summary").innerHTML = frame
      ? (esc((FRIEND_NAMES[frame.from] || frame.from) + (frame.to ? " → " + (FRIEND_NAMES[frame.to] || frame.to) : "") + ": " + frame.summary) +
         '<span class="raw">' + esc(frame.rawLog) + '</span>')
      : "No recorded night logs for this target yet.";
  }

  const activeFrame = isReplay
    ? (timeline.length ? timeline[Math.min(S.replayIndex, timeline.length - 1)] : null)
    : (isLiveActive ? latestLog : null);

  const packetPath = activeFrame?.to && activeFrame.to !== activeFrame.from
    ? edgeCurve(activeFrame.from, activeFrame.to)
    : "";
  const activeEdgeKey = activeFrame?.to && activeFrame.to !== activeFrame.from
    ? (activeFrame.from + "->" + activeFrame.to)
    : (S.crewEdge || (crew.edges[0] ? crew.edges[0].from + "->" + crew.edges[0].to : ""));

  const routePairs = new Map();
  for (const ed of crew.edges.slice(0, 7)) routePairs.set(ed.from + "->" + ed.to, ed.channels);
  if (activeFrame?.to && activeFrame.to !== activeFrame.from) {
    const k = activeFrame.from + "->" + activeFrame.to;
    if (!routePairs.has(k)) routePairs.set(k, [activeFrame.channel]);
  }

  const trails = [...routePairs.entries()].map(([k, channels]) => {
    if (S.crewEdge && S.crewEdge !== k && !isReplay) return "";
    const parts = k.split("->");
    const d = edgeCurve(parts[0], parts[1]);
    if (!d) return "";
    const hot = k === activeEdgeKey;
    const stroke = channels.includes("handoff") ? "#D97706" : hot ? "#49B6E5" : "#D1D5DB";
    const animCls = hot && (isReplay || isLiveActive) ? "trail-active" : "";
    return '<path d="' + d + '" fill="none" stroke="' + stroke + '" stroke-width="' + (hot ? "2.4" : "1.5") + '" stroke-dasharray="6 5" class="' + animCls + '" opacity="' + (hot ? "0.96" : "0.52") + '"/>';
  }).join("");

  const packetDur = isReplay ? Math.max(0.28, +(1.15 / S.replaySpeed).toFixed(2)) : 1.7;
  const packetRepeat = isReplay ? "1" : (p.status === "running" ? "indefinite" : "1");
  const packetHtml = packetPath && activeFrame
    ? packetTransferSvg(packetPath, activeFrame.channel, activeFrame.step || activeFrame.logKind, packetDur, packetRepeat)
    : "";

  const stageWorkers = crew.workers.map((w) => {
    if (!activeFrame) return w;
    if (w.id === activeFrame.from) {
      return {
        ...w,
        state: activeFrame.tool && !activeFrame.to ? "toiling" : "communicating",
        currentTool: isReplay ? activeFrame.tool : (activeFrame.tool || w.currentTool),
        currentToolOrigin: isReplay ? activeFrame.toolOrigin : (activeFrame.toolOrigin || w.currentToolOrigin),
        speech: isReplay ? activeFrame.summary : (p.status === "running" ? w.speech : activeFrame.summary)
      };
    }
    if (activeFrame.to && w.id === activeFrame.to) {
      return {
        ...w,
        state: activeFrame.channel === "handoff" ? "alert" : "communicating",
        currentTool: isReplay ? undefined : w.currentTool,
        speech: isReplay
          ? ("From " + (FRIEND_NAMES[activeFrame.from] || activeFrame.from) + ": " + activeFrame.summary)
          : w.speech
      };
    }
    return isReplay ? { ...w, state: "resting", currentTool: undefined } : w;
  });

  const suspects = crew.counts.queued + p.counts.parkedQueue;
  const stageDecor =
    '<g transform="translate(540 278)" stroke="#1F2937" stroke-width="1.7">' +
      '<rect x="-64" y="-20" width="128" height="16" rx="5" fill="#E58A4E" fill-opacity=".88"/>' +
      '<rect x="-64" y="-6" width="128" height="22" rx="5" fill="#E58A4E" fill-opacity=".94"/>' +
      '<rect x="-75" y="-14" width="12" height="30" rx="4" fill="#E58A4E"/>' +
      '<rect x="63" y="-14" width="12" height="30" rx="4" fill="#E58A4E"/>' +
      '<text x="0" y="34" text-anchor="middle" stroke="none" font-family="JetBrains Mono, monospace" font-size="10.5" letter-spacing="0.06em" fill="#4B5563">CENTRAL PERK &middot; OMEGA CREW</text>' +
    '</g>';

  // Signature check prevents background polls from resetting flying SVG <animateMotion> packets mid-flight
  const stageSig = [
    p.configFile,
    S.crewMode,
    isReplay ? S.replayIndex : (latestLog?.id || "empty"),
    isReplay ? S.replaySpeed : p.status,
    hasLiveBurst ? S._liveBurstId : "",
    S.crewWorker || "",
    S.crewEdge || "",
    stageWorkers.map((w) => w.id + ":" + w.state + ":" + w.speech + ":" + (w.currentTool || "")).join("|")
  ].join("::");

  if (S._stageSig !== stageSig) {
    S._stageSig = stageSig;
    document.getElementById("crew-stage-box").innerHTML =
      '<svg class="perk-svg" viewBox="0 0 1080 556" role="img" aria-label="Friends Omega Crew at Central Perk">' +
        trails + stageDecor + stageWorkers.map((w) => drawFriendSvg(w, S.crewWorker === w.id, suspects)).join("") + packetHtml +
      '</svg>';
  }

  const insp = document.getElementById("crew-inspector");
  const chosen = crew.workers.find((w) => w.id === S.crewWorker);
  if (!chosen) {
    insp.classList.add("hidden");
  } else {
    insp.classList.remove("hidden");
    const myTools = crew.toolInventory.filter((t) => t.owner === chosen.id);
    insp.innerHTML =
      '<div class="card-head" style="margin-bottom:var(--space-8)">' +
        '<div class="row" style="align-items:center"><strong>' + esc(chosen.name) + '</strong><code>' + esc(chosen.omegaRole) + '</code><span class="badge">' + esc(chosen.model) + '</span></div>' +
        '<button type="button" class="copy-btn" data-close-crew-worker="1">Close</button>' +
      '</div>' +
      '<div class="muted" style="margin-bottom:var(--space-12)">' + esc(chosen.currentTask) + ' &mdash; &ldquo;' + esc(chosen.speech) + '&rdquo;</div>' +
      '<div class="row">' + (myTools.map((t) =>
        '<span class="origin-tag ' + esc(t.origin) + '">' + esc(t.label) + ' (' + t.calls + ')</span>'
      ).join("") || '<span class="muted">Approval target only (no direct tool calls)</span>') + '</div>';
  }

  document.getElementById("crew-msg-count").textContent = crew.messages.length + " recorded";
  document.getElementById("crew-edge-pills").innerHTML =
    '<button type="button" class="pill ' + (!S.crewEdge ? "active" : "") + '" data-crew-edge="">All ' + crew.messages.length + '</button>' +
    crew.edges.slice(0, 4).map((ed) => {
      const k = ed.from + "->" + ed.to;
      return '<button type="button" class="pill ' + (S.crewEdge === k ? "active" : "") + '" data-crew-edge="' + esc(k) + '">' +
        esc((FRIEND_NAMES[ed.from] || ed.from) + " → " + (FRIEND_NAMES[ed.to] || ed.to)) + ' ' + ed.count + '</button>';
    }).join("");

  const mq = S.crewMsgQuery.trim().toLowerCase();
  const msgs = crew.messages.filter((m) => {
    if (S.crewEdge && (m.from + "->" + m.to) !== S.crewEdge) return false;
    if (S.crewWorker && m.from !== S.crewWorker && m.to !== S.crewWorker) return false;
    if (!mq) return true;
    return [m.from, m.to, FRIEND_NAMES[m.from], FRIEND_NAMES[m.to], m.channel, m.itemPkg, m.summary, m.body].join(" ").toLowerCase().includes(mq);
  });
  document.getElementById("crew-msg-tbody").innerHTML = msgs.slice(0, 80).map((m) => {
    const open = S.expandedCrewMsgs.has(m.id);
    const fromName = FRIEND_NAMES[m.from] || m.from;
    const toName = FRIEND_NAMES[m.to] || m.to;
    const row = '<tr class="' + (m.body ? "clickable " : "") + (open ? "selected" : "") + '" data-crew-msg="' + esc(m.id) + '">' +
      '<td class="nowrap"><code>' + esc((m.at || "").slice(11, 19)) + '</code></td>' +
      '<td class="agent-cell nowrap"><strong>' + esc(fromName + " → " + toName) + '</strong><code>' + esc(m.from + " → " + m.to) + '</code></td>' +
      '<td><span class="badge ' + (m.channel === "handoff" ? "warn" : "") + '">' + esc(m.channel) + '</span></td>' +
      '<td>' + (m.itemPkg ? '<code>' + esc(m.itemPkg) + '</code>' : '<span class="muted">&ndash;</span>') + '</td>' +
      '<td class="reason">' + esc(m.summary) + '</td></tr>';
    const detail = open && m.body ? '<tr class="detail-row"><td colspan="5"><pre>' + esc(m.body) + '</pre></td></tr>' : '';
    return row + detail;
  }).join("") || '<tr><td colspan="5" class="empty">No inter-agent messages match this filter.</td></tr>';

  const ts = crew.toolSummary;
  document.getElementById("crew-tool-summary").textContent =
    ts.providedUsed + "/" + ts.providedTotal + " provided used (" + ts.providedCalls + " calls) · " +
    ts.builtinUsed + "/" + ts.builtinTotal + " built-in used (" + ts.builtinCalls + " calls)" +
    (ts.denials ? " · " + ts.denials + " denied" : "");

  const toolPills = [
    ["all", "All " + crew.toolInventory.length],
    ["provided", "Provided " + ts.providedTotal],
    ["builtin", "Built-in " + ts.builtinTotal],
    ["used", "Used " + (ts.providedUsed + ts.builtinUsed)],
    ["standby", "Standby " + (crew.toolInventory.length - ts.providedUsed - ts.builtinUsed)]
  ];
  document.getElementById("crew-tool-pills").innerHTML = toolPills.map(([k, lbl]) =>
    '<button type="button" class="pill ' + (S.crewToolFilter === k ? "active" : "") + '" data-crew-tool-filter="' + k + '">' + esc(lbl) + '</button>'
  ).join("");

  const tq = S.crewToolQuery.trim().toLowerCase();
  const tools = crew.toolInventory.filter((t) => {
    if (S.crewWorker && t.owner !== S.crewWorker) return false;
    if (S.crewToolFilter === "provided" && t.origin !== "provided") return false;
    if (S.crewToolFilter === "builtin" && t.origin !== "builtin") return false;
    if (S.crewToolFilter === "used" && !t.used) return false;
    if (S.crewToolFilter === "standby" && t.used) return false;
    if (!tq) return true;
    return [t.name, t.label, t.owner, FRIEND_NAMES[t.owner], t.description, t.lastTarget].join(" ").toLowerCase().includes(tq);
  });

  document.getElementById("crew-tools-tbody").innerHTML = tools.map((t) => {
    const open = S.expandedCrewTools.has(t.name);
    const recent = open ? crew.toolCalls.filter((c) => c.tool === t.name).slice(0, 6) : [];
    const statusHtml = t.denials
      ? '<span class="badge err">' + t.denials + ' denied</span>'
      : t.errors
        ? '<span class="badge warn">' + t.errors + ' err</span>'
        : t.used
          ? '<span class="badge ok">used</span>'
          : '<span class="badge">standby</span>';
    const row = '<tr class="' + (t.used ? "clickable " : "") + (open ? "selected" : "") + '" data-crew-tool="' + esc(t.name) + '">' +
      '<td class="nowrap"><code>' + esc(t.label) + '</code></td>' +
      '<td><span class="origin-tag ' + esc(t.origin) + '">' + esc(t.origin === "provided" ? "provided" : "built-in") + '</span></td>' +
      '<td class="agent-cell nowrap"><strong>' + esc(FRIEND_NAMES[t.owner] || t.owner) + '</strong><code>' + esc(t.owner) + '</code></td>' +
      '<td>' + t.calls + '</td>' +
      '<td>' + statusHtml + '</td>' +
      '<td class="reason">' + esc(t.lastTarget || t.description) + '</td></tr>';
    const detail = open && recent.length
      ? '<tr class="detail-row"><td colspan="6"><pre>' + esc(recent.map((c) =>
          (c.at ? c.at.slice(11, 19) + " " : "") + "[" + c.status + "] " + c.target + (c.detail ? "\\n" + c.detail : "")
        ).join("\\n---\\n")) + '</pre></td></tr>'
      : '';
    return row + detail;
  }).join("") || '<tr><td colspan="6" class="empty">No tools match this filter.</td></tr>';
}
`;
