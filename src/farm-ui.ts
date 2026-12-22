/**
 * Clean Friends × real Omega Crew tab embedded directly into the main Vampire Agents dashboard
 * (src/dashboard.ts). Preserves 100% of the existing Doodle UI & design tokens while drawing the
 * six Friends characters from src/report/friends.ts as the six real Omega runtime entities.
 */

export const CREW_CSS = `
  .perk-stage{border:1.5px dashed var(--color-line);border-radius:var(--radius-doodle);background:var(--color-surface);overflow:hidden}
  .perk-svg{display:block;width:100%;height:auto;user-select:none}
  .friend-node{cursor:pointer}
  .friend-node:hover .friend-ring{stroke:var(--color-primary);stroke-width:2.5}
  .friend-node.selected .friend-ring{stroke:var(--color-secondary);stroke-width:2.8;stroke-dasharray:none}
  .trail-active{stroke-dasharray:6 5;animation:perk-march 1s linear infinite}
  @keyframes perk-march{to{stroke-dashoffset:-22}}
  .origin-tag{display:inline-flex;align-items:center;padding:0 var(--space-8);border-radius:var(--radius-pill);font:var(--text-14)/1.6 var(--font-mono);border:1.5px solid var(--color-line);white-space:nowrap}
  .origin-tag.provided{background:var(--color-success-soft);border-color:var(--color-success);color:var(--color-success-text)}
  .origin-tag.builtin{background:var(--color-primary-soft);border-color:var(--color-primary);color:var(--color-secondary)}
`;

export const CREW_VIEW_HTML = `
    <div id="view-crew" class="hidden">
      <div class="card" style="margin-bottom:var(--space-24)">
        <div class="card-head">
          <h2 class="card-title">Central Perk &middot; Real Omega Crew</h2>
          <span class="muted">Click any Friend to inspect their Omega role, tools &amp; handoffs</span>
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
          <input id="crew-msg-search" class="search" type="search" placeholder="Filter by character, package or message" aria-label="Filter messages" autocomplete="off">
        </div>
        <div class="scroll">
          <table>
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
          <table>
            <thead><tr><th>Tool</th><th>Origin</th><th>Agent</th><th>Calls</th><th>Status</th><th>Target / Purpose</th></tr></thead>
            <tbody id="crew-tools-tbody"></tbody>
          </table>
        </div>
      </div>
    </div>`;

export const CREW_CLIENT_JS = `
const FRIEND_HAIR = {
  rachel: { color: "#B98552", back: "M-16,-4 Q-18,-21 0,-20 Q18,-21 16,-4 Q19,10 25,24 Q17,20 14,27 Q12,16 12,6 L-12,6 Q-12,16 -14,27 Q-17,20 -25,24 Q-19,10 -16,-4Z", top: "M-15,-3 Q-13,-19 2,-19 Q16,-18 15,-2 Q5,-13 -15,-3Z" },
  monica: { color: "#2E2420", back: "M-17,-4 Q-18,-21 0,-20 Q18,-21 17,-4 L18,13 L10,13 L12,0 L-12,0 L-10,13 L-18,13Z", top: "M-15,-4 Q-14,-19 0,-19 Q14,-19 15,-4 Q8,-9 0,-7 Q-8,-9 -15,-4Z" },
  phoebe: { color: "#E8C766", back: "M-16,-4 Q-18,-21 0,-20 Q18,-21 16,-4 Q22,8 18,18 Q24,28 18,42 L12,42 Q14,26 12,8 L-12,8 Q-14,26 -12,42 L-18,42 Q-24,28 -18,18 Q-22,8 -16,-4Z", top: "M-15,-3 Q-12,-19 0,-19 Q12,-19 15,-3 Q4,-11 -15,-3Z" },
  ross: { color: "#4A3426", top: "M-15,-2 Q-16,-19 0,-18 Q16,-19 15,-3 Q8,-11 0,-10 Q-8,-11 -15,-2Z" },
  chandler: { color: "#7A5536", top: "M-15,-1 Q-16,-19 0,-18 Q16,-19 15,-2 Q10,-9 -3,-11 Q-9,-8 -15,-1Z" },
  joey: { color: "#231A15", top: "M-15,-3 L-14,-12 L-9,-10 L-7,-19 L-2,-13 L2,-21 L5,-13 L10,-18 L11,-10 L15,-12 L15,-3 Q0,-10 -15,-3Z" }
};

const FRIEND_POS = {
  "night-shift":      { x: 135, y: 120 },
  "triage":           { x: 430, y: 112 },
  "maintainer":       { x: 750, y: 120 },
  "night-shift-item": { x: 225, y: 305 },
  "tirion":           { x: 540, y: 312 },
  "reporter":         { x: 845, y: 302 }
};

const FRIEND_NAMES = {
  "night-shift": "Phoebe",
  "triage": "Ross",
  "maintainer": "Rachel",
  "night-shift-item": "Monica",
  "tirion": "Joey",
  "reporter": "Chandler"
};

function friendLabel(id) {
  return (FRIEND_NAMES[id] || id) + " (" + id + ")";
}

function friendPropSvg(prop) {
  if (prop === "sandwich") return '<path d="M-12,-3 L12,-3 L9,-9 L-9,-9Z" fill="#F2C879" stroke="#1F2937" stroke-width="1.5"/><path d="M-13,-2 q3,3 6,0 q3,3 6,0 q3,3 6,0 q3,3 6,0" stroke="#16A34A" fill="none" stroke-width="1.5"/><rect x="-12" y="1" width="24" height="4" rx="2" fill="#F2C879" stroke="#1F2937" stroke-width="1.5"/>';
  if (prop === "spray") return '<rect x="-4" y="-5" width="9" height="14" rx="2" fill="#9BD3EC" stroke="#1F2937" stroke-width="1.5"/><path d="M-2,-5 v-5 h7 l3,2" fill="none" stroke="#1F2937" stroke-width="1.5"/><path d="M11,-11 h2 M13,-8 h2" stroke="#49B6E5" stroke-width="1.5"/>';
  if (prop === "mug") return '<path d="M-6,-8 h12 v10 q0,4 -4,4 h-4 q-4,0 -4,-4z" fill="#fff" stroke="#1F2937" stroke-width="1.5"/><path d="M6,-4 q4,0 4,3 q0,4 -4,3" fill="none" stroke="#1F2937" stroke-width="1.5"/>';
  if (prop === "guitar") return '<path d="M5,-9 L26,-22" stroke="#1F2937" stroke-width="2.4"/><ellipse cx="0" cy="0" rx="10" ry="8" fill="#D9A066" stroke="#1F2937" stroke-width="1.5" transform="rotate(-28)"/><circle cx="-2" cy="1" r="2.2" fill="#1F2937"/>';
  if (prop === "plug") return '<rect x="-7" y="-5" width="13" height="10" rx="2" fill="#fff" stroke="#1F2937" stroke-width="1.5"/><path d="M-12,-2 h5 M-12,2 h5" stroke="#1F2937" stroke-width="1.5"/><path d="M8,-6 l-4,6 h4 l-4,7" fill="none" stroke="#D97706" stroke-width="1.6"/>';
  if (prop === "laptop") return '<rect x="-11" y="-15" width="22" height="14" rx="2" fill="#fff" stroke="#1F2937" stroke-width="1.5"/><path d="M-14,-1 h28 l-2,3 h-24z" fill="#E5E7EB" stroke="#1F2937" stroke-width="1.4"/>';
  return '<rect x="-8" y="-11" width="16" height="19" rx="1" fill="#fff" stroke="#1F2937" stroke-width="1.5"/><path d="M-5,-6 h10 M-5,-2 h10 M-5,2 h6" stroke="#1F2937" stroke-width="1.3"/>';
}

function drawFriendSvg(w, selected) {
  const pos = FRIEND_POS[w.id];
  if (!pos) return "";
  const hair = FRIEND_HAIR[w.friend] || FRIEND_HAIR.ross;
  const active = w.state === "toiling" || w.state === "communicating";
  const ringStroke = w.state === "toiling" ? "#16A34A" : w.state === "communicating" ? "#49B6E5" : w.state === "alert" || w.state === "waiting" ? "#D97706" : "#CBD5E1";
  const ringFill = w.state === "toiling" ? "#DCFCE7" : w.state === "alert" || w.state === "waiting" ? "#FEF3C7" : "#F7F9FB";
  const mouth = w.state === "alert"
    ? '<path d="M-4,8 Q0,4 4,8" fill="none" stroke="#1F2937" stroke-width="1.6"/>'
    : w.friend === "chandler"
      ? '<path d="M-3,7 Q3,9 6,4" fill="none" stroke="#1F2937" stroke-width="1.6"/>'
      : '<path d="M-5,6 Q0,11 5,6" fill="none" stroke="#1F2937" stroke-width="1.6"/>';
  const vest = w.friend === "chandler"
    ? '<path d="M-8,18 L8,18 L6,44 L-6,44Z" fill="#6B7FA3" fill-opacity=".82" stroke="#1F2937" stroke-width="1.4"/><path d="M-4,18 L0,26 L4,18" fill="#fff"/>'
    : '';
  const say = String(w.speech || "").length > 44 ? String(w.speech).slice(0, 43) + "…" : String(w.speech || "");

  return '<g class="friend-node ' + (selected ? "selected" : "") + '" transform="translate(' + pos.x + ' ' + pos.y + ')" data-crew-worker="' + esc(w.id) + '" role="button" tabindex="0" aria-label="' + esc(w.name + " (" + w.id + ")") + '">' +
    '<ellipse class="friend-ring" cx="0" cy="54" rx="58" ry="18" fill="' + ringFill + '" stroke="' + ringStroke + '" stroke-width="' + (active ? "2.4" : "1.6") + '" stroke-dasharray="' + (active ? "none" : "5 4") + '"/>' +
    '<g stroke="#1F2937" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M0,15 L0,48 M0,48 L-9,74 l-5,0 M0,48 L9,74 l5,0" fill="none"/>' +
      vest +
      '<path d="M0,24 L-14,40 M0,24 L20,34" fill="none"/>' +
    '</g>' +
    '<g transform="translate(0 0)">' +
      (hair.back ? '<path d="' + hair.back + '" fill="' + hair.color + '" fill-opacity=".88"/>' : '') +
      '<circle r="15" fill="#fff" stroke="#1F2937" stroke-width="2"/>' +
      '<path d="' + hair.top + '" fill="' + hair.color + '" fill-opacity=".92"/>' +
      '<circle cx="-4" cy="-1" r="1.5" fill="#1F2937"/><circle cx="4" cy="-1" r="1.5" fill="#1F2937"/>' +
      mouth +
    '</g>' +
    '<g transform="translate(22 34)">' + friendPropSvg(w.prop) + '</g>' +
    '<text x="0" y="92" text-anchor="middle" font-family="Delius Swash Caps, Delius, sans-serif" font-size="14" fill="#263D5B">' + esc(w.name) + '</text>' +
    '<text x="0" y="106" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="10.5" fill="#4B5563">' + esc(w.id) + '</text>' +
    '<g transform="translate(0 -34)">' +
      '<rect x="-106" y="-17" width="212" height="24" rx="7" fill="#FFFFFF" stroke="#263D5B" stroke-width="1.4"/>' +
      '<path d="M-5,7 L0,13 L5,7" fill="#FFFFFF" stroke="#263D5B" stroke-width="1.4"/>' +
      '<text x="0" y="-1" text-anchor="middle" font-family="Delius, sans-serif" font-size="11" fill="#111827">' + esc(say) + '</text>' +
    '</g>' +
  '</g>';
}

function renderCrew(p) {
  const crew = p.crew;
  if (!crew) return;
  const leadEdge = crew.edges[0];
  const trails = crew.edges.slice(0, 8).map((ed) => {
    const a = FRIEND_POS[ed.from];
    const b = FRIEND_POS[ed.to];
    if (!a || !b) return "";
    const mx = Math.round((a.x + b.x) / 2);
    const my = Math.round((a.y + b.y) / 2 - 20);
    const d = "M" + a.x + "," + (a.y + 30) + " Q" + mx + "," + my + " " + b.x + "," + (b.y + 30);
    const hot = leadEdge && leadEdge.from === ed.from && leadEdge.to === ed.to;
    const stroke = ed.channels.includes("handoff") ? "#D97706" : hot ? "#263D5B" : "#CBD5E1";
    return '<g>' +
      '<path d="' + d + '" fill="none" stroke="' + stroke + '" stroke-width="' + (hot ? "2.2" : "1.5") + '" stroke-dasharray="6 5" class="' + (hot ? "trail-active" : "") + '"/>' +
      '<rect x="' + (mx - 15) + '" y="' + (my - 8) + '" width="30" height="15" rx="7" fill="#fff" stroke="' + stroke + '" stroke-width="1.2"/>' +
      '<text x="' + mx + '" y="' + (my + 3) + '" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="9.5" fill="#263D5B">&times;' + ed.count + '</text>' +
    '</g>';
  }).join("");

  const suspects = crew.counts.queued + p.counts.parkedQueue;
  const stageDecor =
    '<!-- Central Perk orange couch & Ross suspect easel -->' +
    '<g transform="translate(505 212)" stroke="#1F2937" stroke-width="1.7">' +
      '<rect x="-62" y="-18" width="124" height="16" rx="5" fill="#E58A4E" fill-opacity=".88"/>' +
      '<rect x="-62" y="-4" width="124" height="22" rx="5" fill="#E58A4E" fill-opacity=".92"/>' +
      '<rect x="-72" y="-12" width="12" height="30" rx="4" fill="#E58A4E"/>' +
      '<rect x="60" y="-12" width="12" height="30" rx="4" fill="#E58A4E"/>' +
      '<text x="0" y="34" text-anchor="middle" stroke="none" font-family="JetBrains Mono, monospace" font-size="10" fill="#4B5563">CENTRAL PERK &middot; OMEGA CREW</text>' +
    '</g>' +
    '<g transform="translate(530 96)" stroke="#1F2937" stroke-width="1.6">' +
      '<rect x="0" y="0" width="54" height="38" rx="2" fill="#fff"/>' +
      '<path d="M10,38 L6,64 M44,38 L48,64" fill="none"/>' +
      '<text x="27" y="27" text-anchor="middle" stroke="none" font-family="Delius Swash Caps, sans-serif" font-size="18" fill="#DC2626">' + suspects + '</text>' +
    '</g>';

  document.getElementById("crew-stage-box").innerHTML =
    '<svg class="perk-svg" viewBox="0 0 980 435" role="img" aria-label="Friends Omega Crew at Central Perk">' +
      trails + stageDecor + crew.workers.map((w) => drawFriendSvg(w, S.crewWorker === w.id)).join("") +
    '</svg>';

  const insp = document.getElementById("crew-inspector");
  const chosen = crew.workers.find((w) => w.id === S.crewWorker);
  if (!chosen) {
    insp.classList.add("hidden");
  } else {
    insp.classList.remove("hidden");
    const myTools = crew.toolInventory.filter((t) => t.owner === chosen.id);
    insp.innerHTML =
      '<div class="card-head" style="margin-bottom:var(--space-8)">' +
        '<div><strong>' + esc(chosen.name) + '</strong> &middot; <code>' + esc(chosen.omegaRole) + '</code> &middot; <span class="badge">' + esc(chosen.model) + '</span></div>' +
        '<button type="button" class="copy-btn" data-close-crew-worker="1">Close</button>' +
      '</div>' +
      '<div class="muted" style="margin-bottom:var(--space-8)">' + esc(chosen.currentTask) + ' &mdash; &ldquo;' + esc(chosen.speech) + '&rdquo;</div>' +
      '<div class="row">' + (myTools.map((t) =>
        '<span class="origin-tag ' + esc(t.origin) + '">' + esc(t.label) + ' (' + t.calls + ')</span>'
      ).join("") || '<span class="muted">Approval target only (no direct tool calls)</span>') + '</div>';
  }

  document.getElementById("crew-msg-count").textContent = crew.messages.length + " recorded";
  document.getElementById("crew-edge-pills").innerHTML =
    '<button type="button" class="pill ' + (!S.crewEdge ? "active" : "") + '" data-crew-edge="">All ' + crew.messages.length + '</button>' +
    crew.edges.map((ed) => {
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
    const row = '<tr class="' + (m.body ? "clickable " : "") + (open ? "selected" : "") + '" data-crew-msg="' + esc(m.id) + '">' +
      '<td class="nowrap"><code>' + esc((m.at || "").slice(11, 19)) + '</code></td>' +
      '<td class="nowrap"><code>' + esc(friendLabel(m.from) + " → " + friendLabel(m.to)) + '</code></td>' +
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
      '<td class="nowrap"><code>' + esc(friendLabel(t.owner)) + '</code></td>' +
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
