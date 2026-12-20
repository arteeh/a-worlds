const ALLOWED_REFRESH = new Set([5, 15, 30, 60]);

const HTML_HEADERS = Object.freeze({
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
  'content-security-policy':
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
});

const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow'
});

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatNumber(n) {
  return (Number(n) || 0).toLocaleString('en-US');
}

function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (v) => String(v).padStart(2, '0');
  if (days > 0) return `${days}d ${pad(hours)}h ${pad(mins)}m ${pad(secs)}s`;
  if (hours > 0) return `${hours}h ${pad(mins)}m ${pad(secs)}s`;
  if (mins > 0) return `${mins}m ${pad(secs)}s`;
  return `${secs}s`;
}

function formatMiB(bytes) {
  const value = (Number(bytes) || 0) / (1024 * 1024);
  return `${value.toFixed(1)} MiB`;
}

function formatLocalTimestamp(date, timeZone) {
  try {
    return new Intl.DateTimeFormat('sv-SE', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

function parseRefreshParam(raw) {
  if (!raw || !/^\d+$/.test(raw)) return 0;
  const n = Number.parseInt(raw, 10);
  return ALLOWED_REFRESH.has(n) ? n : 0;
}

function getRuntimeLabel() {
  if (typeof Bun !== 'undefined' && Bun && Bun.version) {
    return `Bun ${Bun.version}`;
  }
  return `Node ${process.version}`;
}

export function renderStatisticsHtml(snapshot, { refreshSeconds = 0 } = {}) {
  const s = snapshot;
  const refreshMeta = refreshSeconds > 0 ? `<meta http-equiv="refresh" content="${refreshSeconds}">` : '';
  const refreshLinks = [0, 5, 30]
    .map((sec) => {
      const label = sec === 0 ? 'off' : `${sec}s`;
      const href = sec === 0 ? '/' : `/?refresh=${sec}`;
      const cls = sec === refreshSeconds ? ' class="active"' : '';
      return `<a href="${href}"${cls}>${label}</a>`;
    })
    .join(' ');

  const windowSub = (w) => {
    const mode = w.exact ? 'exact' : 'daily sum';
    return `${formatNumber(w.visits)} visits · ${mode}`;
  };

  const activeRoomsHtml = s.rooms
    .filter((r) => r.configured)
    .map(
      (r) => `<tr>
        <td><strong>${escapeHtml(r.room)}</strong></td>
        <td class="mono muted">${escapeHtml(r.origins.join(', '))}</td>
        <td class="num"><strong>${formatNumber(r.online)}</strong> <span class="muted">/ ${formatNumber(r.capacity)}</span></td>
        <td class="num">${formatNumber(r.activePortals)}</td>
        <td class="num">${formatNumber(r.today.unique)} <span class="muted">/ ${formatNumber(r.today.visits)}</span></td>
        <td class="num">${formatNumber(r.last7d.unique)} <span class="muted">/ ${formatNumber(r.last7d.visits)}</span></td>
        <td class="num">${formatNumber(r.last30d.unique)} <span class="muted">/ ${formatNumber(r.last30d.visits)}</span></td>
        <td class="num">${formatNumber(r.allTimeVisits)}</td>
      </tr>`
    )
    .join('');

  const archivedRooms = s.rooms.filter((r) => !r.configured && r.allTimeVisits > 0);
  const archivedRoomsHtml =
    archivedRooms.length > 0
      ? `<section>
      <h2>Archived Rooms <span class="muted">(historical counts)</span></h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Room</th><th class="num">Today (u/v)</th><th class="num">7d (u/v)</th><th class="num">30d (u/v)</th><th class="num">All-time visits</th></tr></thead>
        <tbody>${archivedRooms
          .map(
            (r) => `<tr>
          <td>${escapeHtml(r.room)}</td>
          <td class="num">${formatNumber(r.today.unique)} <span class="muted">/ ${formatNumber(r.today.visits)}</span></td>
          <td class="num">${formatNumber(r.last7d.unique)} <span class="muted">/ ${formatNumber(r.last7d.visits)}</span></td>
          <td class="num">${formatNumber(r.last30d.unique)} <span class="muted">/ ${formatNumber(r.last30d.visits)}</span></td>
          <td class="num">${formatNumber(r.allTimeVisits)}</td>
        </tr>`
          )
          .join('')}</tbody>
      </table></div>
    </section>`
      : '';

  const portalClickEntries = Object.entries(s.portalClicks || {}).sort((a, b) => b[1].allTime - a[1].allTime);
  const portalClicksHtml =
    portalClickEntries.length > 0
      ? `<section>
      <h2>Portal Clicks</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Portal</th><th class="num">Today</th><th class="num">Last 7d</th><th class="num">All-time</th></tr></thead>
        <tbody>${portalClickEntries
          .map(
            ([name, c]) => `<tr>
          <td>${escapeHtml(name)}</td>
          <td class="num">${formatNumber(c.today)}</td>
          <td class="num">${formatNumber(c.last7d)}</td>
          <td class="num">${formatNumber(c.allTime)}</td>
        </tr>`
          )
          .join('')}</tbody>
      </table></div>
    </section>`
      : '';

  const maxDailyVisits = Math.max(1, ...s.dailySeries.map((d) => d.visits));
  const dailyRowsHtml = s.dailySeries
    .map((d) => {
      const pct = Math.round((d.visits / maxDailyVisits) * 100);
      return `<tr>
        <td class="mono">${escapeHtml(d.day)}</td>
        <td class="num">${formatNumber(d.unique)}</td>
        <td class="num">${formatNumber(d.visits)}</td>
        <td class="bar-cell">${d.visits > 0 ? `<span class="bar" style="width:${pct}%"></span>` : ''}</td>
      </tr>`;
    })
    .join('');

  const diag = s.diagnostics;
  const cfg = s.config;
  const mem = s.runtime.memory;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<link rel="icon" href="data:,">
${refreshMeta}
<title>${escapeHtml(s.service)} — Statistics</title>
<style>
:root{color-scheme:light dark;--bg:#f8f9fb;--fg:#111827;--muted:#6b7280;--card:#ffffff;--border:#e5e7eb;--accent:#0f766e;--ok-bg:#dcfce7;--ok-fg:#166534;--bar:#14b8a6}
@media(prefers-color-scheme:dark){:root{--bg:#0b0f14;--fg:#e5e7eb;--muted:#9ca3af;--card:#111821;--border:#1f2937;--accent:#2dd4bf;--ok-bg:#052e16;--ok-fg:#86efac;--bar:#14b8a6}}
*{box-sizing:border-box}
body{margin:0;padding:1.25rem;font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--fg)}
main{max-width:980px;margin:0 auto;display:grid;gap:1.1rem}
header{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:.5rem 1rem;border-bottom:1px solid var(--border);padding-bottom:.75rem}
h1{margin:0;font-size:1.15rem;display:flex;align-items:center;gap:.5rem}
h2{margin:0 0 .5rem;font-size:.9rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
.pill{font-size:.75rem;font-weight:600;padding:.1rem .45rem;border-radius:999px;background:var(--ok-bg);color:var(--ok-fg)}
.meta{font-size:.82rem;color:var(--muted);display:flex;flex-wrap:wrap;gap:.65rem;align-items:center}
a{color:var(--accent);text-decoration:none}
a:hover{text-decoration:underline}
a.active{font-weight:700;text-decoration:underline}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:.75rem}
.card{background:var(--card);border:1px solid var(--border);border-radius:8px;padding:.75rem .9rem}
.card .label{font-size:.75rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
.card .val{font-size:1.55rem;font-weight:700;line-height:1.2;margin:.2rem 0;font-variant-numeric:tabular-nums}
.card .sub{font-size:.78rem;color:var(--muted);font-variant-numeric:tabular-nums}
.table-wrap{overflow-x:auto;background:var(--card);border:1px solid var(--border);border-radius:8px}
table{width:100%;border-collapse:collapse;font-size:.86rem}
th,td{padding:.45rem .65rem;border-bottom:1px solid var(--border);text-align:left;vertical-align:middle}
tr:last-child td{border-bottom:0}
th{font-size:.74rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);font-weight:600}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.82rem}
.muted{color:var(--muted)}
.bar-cell{width:38%;min-width:90px}
.bar{display:block;height:8px;border-radius:4px;background:var(--bar);min-width:2px}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:.75rem}
.kv td:first-child{color:var(--muted);width:48%}
.kv td:last-child{text-align:right;font-variant-numeric:tabular-nums}
footer{font-size:.78rem;color:var(--muted);text-align:right}
</style>
</head>
<body>
<main>
  <header>
    <h1>${escapeHtml(s.service)} <span class="pill">${escapeHtml(s.status)}</span></h1>
    <div class="meta">
      <span>${escapeHtml(s.generatedAtLocal)} (${escapeHtml(s.timeZone)})</span>
      <span><a href="${refreshSeconds > 0 ? `/?refresh=${refreshSeconds}` : '/'}">Refresh</a></span>
      <span>Auto: ${refreshLinks}</span>
      <span><a href="/statistics.json">JSON</a></span>
    </div>
  </header>

  <section class="cards">
    <div class="card">
      <div class="label">Online Now</div>
      <div class="val">${formatNumber(s.online.users)}</div>
      <div class="sub">${formatNumber(s.online.sockets)} sockets · peak ${formatNumber(s.online.peak)} · max ${formatNumber(s.online.maxClients)}</div>
    </div>
    <div class="card">
      <div class="label">Unique Today</div>
      <div class="val">${formatNumber(s.traffic.today.unique)}</div>
      <div class="sub">${windowSub(s.traffic.today)}</div>
    </div>
    <div class="card">
      <div class="label">Last 7 Days</div>
      <div class="val">${formatNumber(s.traffic.last7d.unique)}</div>
      <div class="sub">${windowSub(s.traffic.last7d)}</div>
    </div>
    <div class="card">
      <div class="label">Last 30 Days</div>
      <div class="val">${formatNumber(s.traffic.last30d.unique)}</div>
      <div class="sub">${windowSub(s.traffic.last30d)}</div>
    </div>
    <div class="card">
      <div class="label">All-Time Visits</div>
      <div class="val">${formatNumber(s.traffic.allTimeVisits)}</div>
      <div class="sub">${formatNumber(s.online.activePortals)} active portals</div>
    </div>
  </section>

  <section>
    <h2>Rooms</h2>
    <div class="table-wrap"><table>
      <thead>
        <tr>
          <th>Room</th>
          <th>Allowed Origin</th>
          <th class="num">Online</th>
          <th class="num">Portals</th>
          <th class="num">Today (u/v)</th>
          <th class="num">7d (u/v)</th>
          <th class="num">30d (u/v)</th>
          <th class="num">All-time</th>
        </tr>
      </thead>
      <tbody>${activeRoomsHtml}</tbody>
    </table></div>
  </section>

  ${archivedRoomsHtml}
  ${portalClicksHtml}

  <section>
    <h2>Daily Activity (Last ${s.dailySeries.length} Days)</h2>
    <div class="table-wrap"><table>
      <thead><tr><th>Date</th><th class="num">Unique</th><th class="num">Visits</th><th>Volume</th></tr></thead>
      <tbody>${dailyRowsHtml}</tbody>
    </table></div>
  </section>

  <section class="grid2">
    <div>
      <h2>Server &amp; Transport</h2>
      <div class="table-wrap"><table class="kv"><tbody>
        <tr><td>Uptime</td><td class="mono">${escapeHtml(formatDuration(s.uptimeMs))}</td></tr>
        <tr><td>Started (UTC)</td><td class="mono">${escapeHtml(s.startedAt)}</td></tr>
        <tr><td>Runtime</td><td class="mono">${escapeHtml(s.runtime.engine)} (${escapeHtml(s.runtime.platform)}/${escapeHtml(s.runtime.arch)})</td></tr>
        <tr><td>Memory (RSS / Heap)</td><td class="mono">${formatMiB(mem.rss)} / ${formatMiB(mem.heapUsed)}</td></tr>
        <tr><td>Mode</td><td class="mono">${escapeHtml(cfg.mode)}</td></tr>
        <tr><td>Origin TLS</td><td class="mono">${cfg.originTls ? 'on' : 'off'}</td></tr>
        <tr><td>Proxy IP header</td><td class="mono">${escapeHtml(cfg.trustProxyHeader || 'direct')}</td></tr>
        <tr><td>Room capacity / Max clients</td><td class="mono">${formatNumber(cfg.roomCapacity)} / ${formatNumber(cfg.maxClients)}</td></tr>
        <tr><td>STUN</td><td class="mono">${escapeHtml(cfg.stunUrls.join(', '))}</td></tr>
        <tr><td>TURN</td><td class="mono">${escapeHtml(cfg.turnHost)}:${escapeHtml(cfg.turnPort)} (tls=${cfg.turnTls ? 'on' : 'off'}, ttl=${escapeHtml(cfg.turnTtlSeconds)}s)</td></tr>
      </tbody></table></div>
    </div>
    <div>
      <h2>Diagnostics (Since Start)</h2>
      <div class="table-wrap"><table class="kv"><tbody>
        <tr><td>Socket connections</td><td>${formatNumber(diag.connectionsTotal)}</td></tr>
        <tr><td>Room joins / leaves</td><td>${formatNumber(diag.roomJoins)} / ${formatNumber(diag.roomLeaves)}</td></tr>
        <tr><td>ICE configs issued</td><td>${formatNumber(diag.iceRequests)}</td></tr>
        <tr><td>Portal upserts / removes</td><td>${formatNumber(diag.portalUpserts)} / ${formatNumber(diag.portalRemoves)}</td></tr>
        <tr><td>Rejected: origin / capacity</td><td>${formatNumber(diag.rejectedOrigin)} / ${formatNumber(diag.rejectedCapacity)}</td></tr>
        <tr><td>Rejected: app / room</td><td>${formatNumber(diag.rejectedApp)} / ${formatNumber(diag.rejectedRoom)}</td></tr>
        <tr><td>Rejected: admission / auth err</td><td>${formatNumber(diag.rejectedAdmission)} / ${formatNumber(diag.authErrors)}</td></tr>
        <tr><td>Counters storage</td><td class="mono">${s.storage.persisted ? 'file' : 'memory-only'}${s.storage.dirty ? ' (pending flush)' : ''}</td></tr>
        <tr><td>Last counters flush</td><td class="mono">${escapeHtml(s.storage.lastSavedAt || 'never')}</td></tr>
        <tr><td>Dedup days in RAM / write errs</td><td class="mono">${formatNumber(s.storage.dedupDaysInMemory)} / ${formatNumber(s.storage.writeErrors)}</td></tr>
      </tbody></table></div>
    </div>
  </section>

  <footer>Anonymous aggregate counts only — no IPs, peer IDs, or secrets stored or exposed.</footer>
</main>
</body>
</html>
`;
}

export function createStatisticsTracker({
  service = 'A-Worlds Signalling',
  roomsConfig = [],
  roomCapacity = 40,
  maxClients = 40,
  mode = 'public',
  originTls = false,
  trustProxyHeader = '',
  stunUrls = [],
  turnHost = '',
  turnPort = 3478,
  turnTls = false,
  turnTtlSeconds = 3600,
  counters,
  portalStore,
  getRoomOnlineCount = () => 0,
  getEngineClientsCount = () => 0,
  now = () => new Date()
} = {}) {
  const startedAtDate = now();
  const startedAtMs = startedAtDate.getTime();
  const startedAt = startedAtDate.toISOString();

  const roomOrigins = new Map();
  for (const entry of roomsConfig) {
    const list = roomOrigins.get(entry.room) || [];
    if (!list.includes(entry.origin)) list.push(entry.origin);
    roomOrigins.set(entry.room, list);
  }
  const configuredRoomNames = [...roomOrigins.keys()];

  const countersState = {
    peakOnline: 0,
    connectionsTotal: 0,
    roomJoins: 0,
    roomLeaves: 0,
    iceRequests: 0,
    portalUpserts: 0,
    portalRemoves: 0,
    rejectedOrigin: 0,
    rejectedCapacity: 0,
    rejectedApp: 0,
    rejectedRoom: 0,
    rejectedAdmission: 0,
    authErrors: 0
  };

  function computeOnline() {
    let users = 0;
    let activePortals = 0;
    const byRoom = new Map();
    for (const room of configuredRoomNames) {
      const count = Math.max(0, Number(getRoomOnlineCount(room)) || 0);
      const portalsCount = portalStore ? portalStore.snapshot(room).length : 0;
      byRoom.set(room, { online: count, activePortals: portalsCount });
      users += count;
      activePortals += portalsCount;
    }
    if (users > countersState.peakOnline) {
      countersState.peakOnline = users;
    }
    return {
      users,
      sockets: Math.max(0, Number(getEngineClientsCount()) || 0),
      peak: countersState.peakOnline,
      maxClients,
      activePortals,
      byRoom
    };
  }

  function getSnapshot() {
    const currentDate = now();
    const online = computeOnline();
    const summary = counters.summarize({ configuredRooms: configuredRoomNames, dailySeriesDays: 14 });
    const mem = process.memoryUsage();

    const orderedRooms = [];
    const seen = new Set();
    for (const room of configuredRoomNames) {
      seen.add(room);
      const live = online.byRoom.get(room) || { online: 0, activePortals: 0 };
      const stats = summary.rooms[room] || {
        today: { visits: 0, unique: 0, exact: true, dailyUniqueSum: 0, dedupSinceStart: 0 },
        last7d: { visits: 0, unique: 0, exact: true, dailyUniqueSum: 0, dedupSinceStart: 0 },
        last30d: { visits: 0, unique: 0, exact: true, dailyUniqueSum: 0, dedupSinceStart: 0 },
        allTimeVisits: 0
      };
      orderedRooms.push({
        room,
        configured: true,
        origins: roomOrigins.get(room) || [],
        capacity: roomCapacity,
        online: live.online,
        activePortals: live.activePortals,
        today: stats.today,
        last7d: stats.last7d,
        last30d: stats.last30d,
        allTimeVisits: stats.allTimeVisits
      });
    }
    for (const [room, stats] of Object.entries(summary.rooms)) {
      if (seen.has(room)) continue;
      orderedRooms.push({
        room,
        configured: false,
        origins: [],
        capacity: 0,
        online: 0,
        activePortals: 0,
        today: stats.today,
        last7d: stats.last7d,
        last30d: stats.last30d,
        allTimeVisits: stats.allTimeVisits
      });
    }

    return {
      service,
      status: 'ok',
      generatedAt: currentDate.toISOString(),
      generatedAtLocal: formatLocalTimestamp(currentDate, summary.timeZone),
      timeZone: summary.timeZone,
      startedAt,
      uptimeMs: Math.max(0, currentDate.getTime() - startedAtMs),
      online: {
        users: online.users,
        sockets: online.sockets,
        peak: online.peak,
        maxClients: online.maxClients,
        activePortals: online.activePortals
      },
      traffic: {
        todayKey: summary.todayKey,
        today: summary.today,
        last7d: summary.last7d,
        last30d: summary.last30d,
        allTimeVisits: summary.allTimeVisits
      },
      rooms: orderedRooms,
      portalClicks: summary.portalClicks,
      dailySeries: summary.dailySeries,
      storage: summary.storage,
      config: {
        mode,
        originTls: Boolean(originTls),
        trustProxyHeader: trustProxyHeader || '',
        roomCapacity,
        maxClients,
        stunUrls: Array.isArray(stunUrls) ? [...stunUrls] : [],
        turnHost,
        turnPort,
        turnTls: Boolean(turnTls),
        turnTtlSeconds
      },
      diagnostics: { ...countersState },
      runtime: {
        engine: getRuntimeLabel(),
        platform: process.platform,
        arch: process.arch,
        memory: {
          rss: mem.rss,
          heapUsed: mem.heapUsed,
          heapTotal: mem.heapTotal
        }
      }
    };
  }

  function handleHttp(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    let parsed;
    try {
      parsed = new URL(req.url || '/', 'http://localhost');
    } catch {
      return false;
    }
    const path = parsed.pathname;
    if (path === '/' || path === '/statistics' || path === '/statistics/') {
      const refreshSeconds = parseRefreshParam(parsed.searchParams.get('refresh'));
      const html = renderStatisticsHtml(getSnapshot(), { refreshSeconds });
      res.writeHead(200, HTML_HEADERS);
      if (req.method === 'HEAD') {
        res.end();
      } else {
        res.end(html);
      }
      return true;
    }
    if (path === '/statistics.json') {
      const body = JSON.stringify(getSnapshot(), null, 2) + '\n';
      res.writeHead(200, JSON_HEADERS);
      if (req.method === 'HEAD') {
        res.end();
      } else {
        res.end(body);
      }
      return true;
    }
    return false;
  }

  return {
    recordConnection() {
      countersState.connectionsTotal += 1;
    },
    recordRoomJoin() {
      countersState.roomJoins += 1;
      computeOnline();
    },
    recordRoomLeave() {
      countersState.roomLeaves += 1;
    },
    recordIceRequest() {
      countersState.iceRequests += 1;
    },
    recordPortalUpsert() {
      countersState.portalUpserts += 1;
    },
    recordPortalRemove() {
      countersState.portalRemoves += 1;
    },
    recordRejectedOrigin() {
      countersState.rejectedOrigin += 1;
    },
    recordRejectedCapacity() {
      countersState.rejectedCapacity += 1;
    },
    recordRejectedApp() {
      countersState.rejectedApp += 1;
    },
    recordRejectedRoom() {
      countersState.rejectedRoom += 1;
    },
    recordRejectedAdmission() {
      countersState.rejectedAdmission += 1;
    },
    recordAuthError() {
      countersState.authErrors += 1;
    },
    getSnapshot,
    handleHttp
  };
}
