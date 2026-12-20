const AUTO_REFRESH_SECONDS = 15;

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
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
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

function stripOriginScheme(origin) {
  return String(origin || '').replace(/^https?:\/\//i, '');
}

function getRuntimeLabel() {
  if (typeof Bun !== 'undefined' && Bun && Bun.version) {
    return `Bun ${Bun.version}`;
  }
  return `Node ${process.version}`;
}

export function renderStatisticsHtml(snapshot) {
  const s = snapshot;
  const activeRooms = s.rooms.filter((r) => r.configured);

  const windowSub = (w) => {
    const visits = `${formatNumber(w.visits)} visits`;
    return w.exact ? visits : `${visits} · daily sum`;
  };

  const roomsHtml = activeRooms
    .map((r) => {
      const host = r.origins.map(stripOriginScheme).join(', ');
      const portalsNote = r.activePortals > 0 ? ` · ${formatNumber(r.activePortals)} portals` : '';
      return `<div class="room">
        <div class="room-head">
          <div>
            <div class="room-name">${escapeHtml(r.room)}</div>
            <div class="room-host mono muted">${escapeHtml(host)}${portalsNote}</div>
          </div>
          <div class="room-online"><strong>${formatNumber(r.online)}</strong><span class="muted"> / ${formatNumber(r.capacity)}</span></div>
        </div>
        <div class="room-metrics">
          <div><span class="k">Today</span><span class="v">${formatNumber(r.today.unique)} <span class="muted">/ ${formatNumber(r.today.visits)}</span></span></div>
          <div><span class="k">7d</span><span class="v">${formatNumber(r.last7d.unique)} <span class="muted">/ ${formatNumber(r.last7d.visits)}</span></span></div>
          <div><span class="k">30d</span><span class="v">${formatNumber(r.last30d.unique)} <span class="muted">/ ${formatNumber(r.last30d.visits)}</span></span></div>
          <div><span class="k">Total</span><span class="v">${formatNumber(r.allTimeVisits)}</span></div>
        </div>
      </div>`;
    })
    .join('');

  const portalClickEntries = Object.entries(s.portalClicks || {}).sort((a, b) => b[1].allTime - a[1].allTime);
  const portalClicksHtml =
    portalClickEntries.length > 0
      ? `<section>
      <h2>Portals</h2>
      <div class="box"><table>
        <thead><tr><th>Target</th><th class="num">7d</th><th class="num">Total</th></tr></thead>
        <tbody>${portalClickEntries
          .map(
            ([name, c]) => `<tr>
          <td>${escapeHtml(name)}</td>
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
      const shortDay = d.day.slice(5);
      return `<tr>
        <td class="mono">${escapeHtml(shortDay)}</td>
        <td class="num">${formatNumber(d.unique)}</td>
        <td class="num">${formatNumber(d.visits)}</td>
        <td class="bar-cell">${d.visits > 0 ? `<span class="bar" style="width:${pct}%"></span>` : ''}</td>
      </tr>`;
    })
    .join('');

  const diag = s.diagnostics;
  const cfg = s.config;
  const mem = s.runtime.memory;
  const rejectedTotal =
    diag.rejectedOrigin +
    diag.rejectedCapacity +
    diag.rejectedApp +
    diag.rejectedRoom +
    diag.rejectedAdmission +
    diag.authErrors;
  const rejectedText =
    rejectedTotal === 0
      ? '0'
      : `${formatNumber(rejectedTotal)} (origin ${formatNumber(diag.rejectedOrigin)}, cap ${formatNumber(diag.rejectedCapacity)}, auth ${formatNumber(diag.rejectedApp + diag.rejectedRoom + diag.rejectedAdmission + diag.authErrors)})`;
  const storageText = s.storage.persisted
    ? s.storage.writeErrors > 0
      ? `file (${formatNumber(s.storage.writeErrors)} write errs)`
      : 'file'
    : 'memory';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta http-equiv="refresh" content="${AUTO_REFRESH_SECONDS}">
<link rel="icon" href="data:,">
<title>${escapeHtml(s.service)}</title>
<style>
:root{color-scheme:light dark;--bg:#f7f8fa;--fg:#111827;--muted:#6b7280;--card:#ffffff;--border:#e5e7eb;--bar:#14b8a6}
@media(prefers-color-scheme:dark){:root{--bg:#0b0f14;--fg:#e5e7eb;--muted:#9ca3af;--card:#111821;--border:#1f2937;--bar:#14b8a6}}
*{box-sizing:border-box}
body{margin:0;padding:1rem;font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--fg)}
main{max-width:780px;margin:0 auto;display:grid;gap:1rem}
header{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:.25rem .75rem}
h1{margin:0;font-size:1.05rem;font-weight:650}
h2{margin:0 0 .4rem;font-size:.72rem;font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.time{font-size:.8rem;color:var(--muted);font-variant-numeric:tabular-nums}
.cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.6rem}
.card,.box{background:var(--card);border:1px solid var(--border);border-radius:8px}
.card{padding:.65rem .75rem}
.card .label{font-size:.7rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
.card .val{font-size:1.45rem;font-weight:700;line-height:1.2;margin:.15rem 0;font-variant-numeric:tabular-nums}
.card .sub{font-size:.75rem;color:var(--muted);font-variant-numeric:tabular-nums}
.rooms{display:grid}
.room{padding:.65rem .75rem;border-bottom:1px solid var(--border);display:grid;gap:.45rem}
.room:last-child{border-bottom:0}
.room-head{display:flex;align-items:baseline;justify-content:space-between;gap:.5rem}
.room-name{font-weight:600}
.room-host{font-size:.78rem;word-break:break-all}
.room-online{font-size:.95rem;white-space:nowrap;font-variant-numeric:tabular-nums}
.room-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.4rem}
.room-metrics .k{display:block;font-size:.68rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
.room-metrics .v{font-size:.84rem;font-variant-numeric:tabular-nums;white-space:nowrap}
table{width:100%;border-collapse:collapse;font-size:.84rem}
th,td{padding:.42rem .65rem;border-bottom:1px solid var(--border);text-align:left;vertical-align:middle}
tr:last-child td{border-bottom:0}
th{font-size:.7rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);font-weight:600}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.8rem}
.muted{color:var(--muted)}
.bar-cell{width:44%}
.bar{display:block;height:7px;border-radius:4px;background:var(--bar)}
.kv td:first-child{color:var(--muted);white-space:nowrap;width:1%}
.kv td:last-child{text-align:right;font-variant-numeric:tabular-nums;word-break:break-word}
@media(max-width:600px){
  body{padding:.75rem}
  .cards{grid-template-columns:repeat(2,minmax(0,1fr))}
  .room-metrics{grid-template-columns:repeat(2,minmax(0,1fr));gap:.35rem .75rem}
  .bar-cell{width:34%}
  th,td{padding:.4rem .5rem}
}
</style>
</head>
<body>
<main>
  <header>
    <h1>${escapeHtml(s.service)}</h1>
    <div class="time">${escapeHtml(s.generatedAtLocal)} · ${escapeHtml(s.timeZone)}</div>
  </header>

  <section class="cards">
    <div class="card">
      <div class="label">Online</div>
      <div class="val">${formatNumber(s.online.users)}</div>
      <div class="sub">peak ${formatNumber(s.online.peak)} · cap ${formatNumber(s.online.maxClients)}</div>
    </div>
    <div class="card">
      <div class="label">Today</div>
      <div class="val">${formatNumber(s.traffic.today.unique)}</div>
      <div class="sub">${windowSub(s.traffic.today)}</div>
    </div>
    <div class="card">
      <div class="label">7 Days</div>
      <div class="val">${formatNumber(s.traffic.last7d.unique)}</div>
      <div class="sub">${windowSub(s.traffic.last7d)}</div>
    </div>
    <div class="card">
      <div class="label">30 Days</div>
      <div class="val">${formatNumber(s.traffic.last30d.unique)}</div>
      <div class="sub">${windowSub(s.traffic.last30d)}</div>
    </div>
  </section>

  <section>
    <h2>Rooms</h2>
    <div class="box rooms">${roomsHtml}</div>
  </section>

  ${portalClicksHtml}

  <section>
    <h2>Last ${s.dailySeries.length} Days</h2>
    <div class="box"><table>
      <thead><tr><th>Date</th><th class="num">Uniq</th><th class="num">Visits</th><th></th></tr></thead>
      <tbody>${dailyRowsHtml}</tbody>
    </table></div>
  </section>

  <section>
    <h2>Debug</h2>
    <div class="box"><table class="kv"><tbody>
      <tr><td>Uptime</td><td class="mono">${escapeHtml(formatDuration(s.uptimeMs))}</td></tr>
      <tr><td>Runtime</td><td class="mono">${escapeHtml(s.runtime.engine)} · ${formatMiB(mem.rss)} RSS</td></tr>
      <tr><td>STUN</td><td class="mono">${escapeHtml(cfg.stunUrls.join(', '))}</td></tr>
      <tr><td>TURN</td><td class="mono">${escapeHtml(cfg.turnHost)}:${escapeHtml(cfg.turnPort)} (${cfg.turnTls ? 'tls' : 'udp/tcp'})</td></tr>
      <tr><td>Session</td><td>${formatNumber(diag.roomJoins)} joins · ${formatNumber(diag.iceRequests)} ICE · ${formatNumber(s.traffic.allTimeVisits)} all-time</td></tr>
      <tr><td>Rejected</td><td>${rejectedText}</td></tr>
      <tr><td>Storage</td><td class="mono">${escapeHtml(storageText)} · ${escapeHtml(cfg.trustProxyHeader || 'direct')}</td></tr>
    </tbody></table></div>
  </section>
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
      const html = renderStatisticsHtml(getSnapshot());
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
