import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { createServer as createHttpsServer, request as httpsRequest } from 'node:https';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.mjs';
import { buildIceServers } from './ice.mjs';
import { createCounterStore } from './counters.mjs';
import { createStatisticsTracker } from './statistics.mjs';

const MAX_PORTALS_PER_ROOM = 24;
const MAX_PORTALS_PER_OWNER = 4;
const MAX_PORTAL_TTL_MS = 600_000;
const MIN_PORTAL_TTL_MS = 1000;
const MAX_PORTAL_ID_LENGTH = 64;
const MAX_PORTAL_OWNER_LENGTH = 32;
const MAX_PORTAL_TITLE_LENGTH = 80;
const MAX_PORTAL_URL_LENGTH = 2048;
const MAX_PORTAL_COORD = 10_000;
const PORTAL_CONTROL_RE = /[\p{Cc}]/u;

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function sanitizeShortText(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  let cleaned = raw
    .replace(/[\p{Cc}]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned.length > maxLen) {
    cleaned = cleaned.slice(0, maxLen).trim();
  }
  return cleaned;
}

function validatePortalUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_PORTAL_URL_LENGTH || PORTAL_CONTROL_RE.test(trimmed)) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  if (!parsed.hostname || parsed.origin === 'null') return null;
  if (parsed.href.length > MAX_PORTAL_URL_LENGTH) return null;
  return parsed.href;
}

function parsePortalPosition(raw) {
  let x;
  let y;
  let z;
  if (Array.isArray(raw) && raw.length === 3) {
    x = Number(raw[0]);
    y = Number(raw[1]);
    z = Number(raw[2]);
  } else if (raw && typeof raw === 'object') {
    x = Number(raw.x);
    y = Number(raw.y);
    z = Number(raw.z);
  } else {
    return null;
  }
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  if (Math.abs(x) > MAX_PORTAL_COORD || Math.abs(y) > MAX_PORTAL_COORD || Math.abs(z) > MAX_PORTAL_COORD) {
    return null;
  }
  return [round4(x), round4(y), round4(z)];
}

export function createRoomPortalStore({
  maxPerRoom = MAX_PORTALS_PER_ROOM,
  maxPerOwner = MAX_PORTALS_PER_OWNER,
  maxTtlMs = MAX_PORTAL_TTL_MS
} = {}) {
  const rooms = new Map();

  function pruneRoom(roomName, now) {
    const map = rooms.get(roomName);
    if (!map) return null;
    for (const [key, entry] of map.entries()) {
      if (entry.expiresAt <= now) {
        map.delete(key);
      }
    }
    if (map.size === 0) {
      rooms.delete(roomName);
      return null;
    }
    return map;
  }

  function toWire(entry, now) {
    const ttlMs = Math.max(MIN_PORTAL_TTL_MS, Math.floor(entry.expiresAt - now));
    return {
      portalKey: entry.portalKey,
      id: entry.id,
      ownerId: entry.ownerId,
      owner: entry.owner,
      audience: 'anyone-here',
      url: entry.url,
      title: entry.title,
      position: entry.position.slice(),
      rotationY: entry.rotationY,
      ttlMs,
      createdAt: entry.createdAt
    };
  }

  return {
    upsert(roomName, ownerId, rawPortal, now = Date.now()) {
      const cleanRoom = sanitizeShortText(roomName, MAX_PORTAL_ID_LENGTH);
      const cleanOwnerId = sanitizeShortText(ownerId, MAX_PORTAL_ID_LENGTH);
      if (!cleanRoom || !cleanOwnerId || !rawPortal || typeof rawPortal !== 'object') return null;
      if (rawPortal.audience !== 'anyone-here') return null;

      const id = sanitizeShortText(rawPortal.id, MAX_PORTAL_ID_LENGTH);
      if (!id) return null;
      const url = validatePortalUrl(rawPortal.url);
      if (!url) return null;
      const position = parsePortalPosition(rawPortal.position);
      if (!position) return null;
      const rotY = Number(rawPortal.rotationY);
      if (!Number.isFinite(rotY)) return null;
      const rawTtlMs = Number(rawPortal.ttlMs);
      if (!Number.isFinite(rawTtlMs) || rawTtlMs <= 0) return null;

      const ttlMs = Math.min(maxTtlMs, Math.max(MIN_PORTAL_TTL_MS, Math.floor(rawTtlMs)));
      const owner = sanitizeShortText(rawPortal.owner, MAX_PORTAL_OWNER_LENGTH) || cleanOwnerId.slice(0, 12);
      const title = sanitizeShortText(rawPortal.title, MAX_PORTAL_TITLE_LENGTH) || new URL(url).hostname;
      const portalKey = `${cleanOwnerId}:${id}`;
      const createdAt = Number.isFinite(Number(rawPortal.createdAt)) ? Number(rawPortal.createdAt) : now;

      let map = pruneRoom(cleanRoom, now);
      if (!map) {
        map = new Map();
        rooms.set(cleanRoom, map);
      }

      if (!map.has(portalKey)) {
        let ownerCount = 0;
        for (const existing of map.values()) {
          if (existing.ownerId === cleanOwnerId) ownerCount += 1;
        }
        if (ownerCount >= maxPerOwner) return null;
        if (map.size >= maxPerRoom) return null;
      }

      const entry = {
        portalKey,
        id,
        ownerId: cleanOwnerId,
        owner,
        url,
        title,
        position,
        rotationY: round4(rotY),
        createdAt,
        expiresAt: now + ttlMs
      };
      map.set(portalKey, entry);
      return toWire(entry, now);
    },

    remove(roomName, ownerId, rawTarget, now = Date.now()) {
      const cleanRoom = sanitizeShortText(roomName, MAX_PORTAL_ID_LENGTH);
      const cleanOwnerId = sanitizeShortText(ownerId, MAX_PORTAL_ID_LENGTH);
      if (!cleanRoom || !cleanOwnerId) return null;

      let rawId = '';
      if (typeof rawTarget === 'string') {
        const prefix = `${cleanOwnerId}:`;
        rawId = rawTarget.startsWith(prefix) ? rawTarget.slice(prefix.length) : rawTarget;
      } else if (rawTarget && typeof rawTarget === 'object') {
        if (typeof rawTarget.id === 'string' && rawTarget.id.trim()) {
          rawId = rawTarget.id;
        } else if (typeof rawTarget.portalKey === 'string') {
          const prefix = `${cleanOwnerId}:`;
          if (rawTarget.portalKey.startsWith(prefix)) {
            rawId = rawTarget.portalKey.slice(prefix.length);
          }
        }
      }

      const id = sanitizeShortText(rawId, MAX_PORTAL_ID_LENGTH);
      if (!id) return null;
      const portalKey = `${cleanOwnerId}:${id}`;

      const map = pruneRoom(cleanRoom, now);
      let removed = false;
      if (map) {
        removed = map.delete(portalKey);
        if (map.size === 0) rooms.delete(cleanRoom);
      }
      return { removed, portalKey, ownerId: cleanOwnerId, id };
    },

    snapshot(roomName, now = Date.now()) {
      const cleanRoom = sanitizeShortText(roomName, MAX_PORTAL_ID_LENGTH);
      if (!cleanRoom) return [];
      const map = pruneRoom(cleanRoom, now);
      if (!map) return [];
      const list = [];
      for (const entry of map.values()) {
        list.push(toWire(entry, now));
      }
      return list;
    }
  };
}

export function createRequestHandler({ statistics = null } = {}) {
  return function handleRequest(req, res) {
    if (statistics && statistics.handleHttp(req, res)) {
      return;
    }
    const isHealth = req.url === '/health' && (req.method === 'GET' || req.method === 'HEAD');
    const headers = {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff'
    };
    res.writeHead(isHealth ? 200 : 404, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(isHealth ? 'ok\n' : 'not found\n');
  };
}

export function createOriginGuards(config) {
  const maxClients = config.capacity * Math.max(1, config.allowedOrigins.size);

  return {
    maxClients,
    allowRequest(origin, currentClients) {
      return (
        typeof origin === 'string' &&
        config.allowedOrigins.has(origin) &&
        Number.isFinite(currentClients) &&
        currentClients < maxClients
      );
    },
    authorizeApp(origin, appName) {
      if (typeof origin !== 'string') return new Error('Missing origin');
      const expected = config.allowedOrigins.get(origin);
      if (!expected || expected !== appName) return new Error('Wrong application');
      return null;
    },
    authorizeRoom(origin, roomName) {
      if (typeof origin !== 'string') return new Error('Missing origin');
      const expected = config.allowedOrigins.get(origin);
      if (!expected || expected !== roomName) return new Error('Wrong room');
      return null;
    }
  };
}

export function extractClientAddress(handshake, trustProxyHeader) {
  if (!handshake) return '';
  if (trustProxyHeader && handshake.headers) {
    const raw = handshake.headers[trustProxyHeader];
    if (typeof raw === 'string' && raw.trim()) {
      return raw.split(',')[0].trim();
    }
  }
  return typeof handshake.address === 'string' ? handshake.address : '';
}

export async function startRelay({
  env = process.env,
  config: providedConfig,
  admission = null,
  ServerClass,
  rtcModule,
  logger = console
} = {}) {
  const config = providedConfig || loadConfig(env);
  const guards = createOriginGuards(config);
  const portalStore = createRoomPortalStore();
  const counters = createCounterStore({
    file: config.counts.file,
    timeZone: config.counts.timeZone,
    onError(err) {
      logger.error('Could not save anonymous counts:', err.code || err.message);
    }
  });

  const SocketIOServer = ServerClass || (await import('socket.io')).Server;
  let rtc = rtcModule;
  if (!rtc) {
    const { default: generalUtil } = await import('open-easyrtc/lib/general_util.js');
    generalUtil.checkModules = () => {};
    rtc = (await import('open-easyrtc')).default;
  }

  const statsEnabled =
    config.statistics && typeof config.statistics.enabled === 'boolean'
      ? config.statistics.enabled
      : admission === null;
  let io = null;
  const statistics = createStatisticsTracker({
    service: 'A-Worlds Signalling',
    roomsConfig: [...config.allowedOrigins.entries()].map(([origin, room]) => ({ origin, room })),
    roomCapacity: config.capacity,
    maxClients: guards.maxClients,
    mode: admission === null ? 'public' : 'private-admission',
    originTls: config.tls.enabled,
    trustProxyHeader: config.counts.trustProxyHeader,
    stunUrls: config.turn.stunUrls,
    turnHost: config.turn.host,
    turnPort: config.turn.port,
    turnTls: config.turn.tlsEnabled,
    turnTtlSeconds: config.turn.ttlSeconds,
    counters,
    portalStore,
    getRoomOnlineCount(roomName) {
      return io?.sockets?.adapter?.rooms?.get(`aw-portals:${roomName}`)?.size ?? 0;
    },
    getEngineClientsCount() {
      return io?.engine?.clientsCount ?? 0;
    }
  });

  const publicRequest = createRequestHandler({ statistics: statsEnabled ? statistics : null });
  if (
    admission !== null &&
    ['handleHttp', 'authorizeSocket', 'isAdmitted'].some((k) => typeof admission[k] !== 'function')
  ) {
    throw new Error('Incomplete private room admission adapter');
  }
  const handleRequest =
    admission === null
      ? publicRequest
      : async (req, res) => {
          try {
            if (!(await admission.handleHttp(req, res))) publicRequest(req, res);
          } catch {
            if (!res.headersSent) res.writeHead(500);
            res.end();
          }
        };
  const server = config.tls.enabled
    ? createHttpsServer(
        {
          key: config.tls.key,
          cert: config.tls.cert,
          minVersion: 'TLSv1.2'
        },
        handleRequest
      )
    : createHttpServer(handleRequest);

  io = new SocketIOServer(server, {
    serveClient: false,
    maxHttpBufferSize: config.maxHttpBufferSize,
    cors: {
      origin: [...config.allowedOrigins.keys()],
      methods: ['GET', 'POST']
    },
    allowRequest(req, done) {
      const origin = req && req.headers ? req.headers.origin : undefined;
      if (typeof origin !== 'string' || !config.allowedOrigins.has(origin)) {
        statistics.recordRejectedOrigin();
        done(null, false);
        return;
      }
      const currentClients = io.engine.clientsCount;
      if (!guards.allowRequest(origin, currentClients)) {
        statistics.recordRejectedCapacity();
        done(null, false);
        return;
      }
      done(null, true);
    }
  });
  io.on('connection', () => {
    statistics.recordConnection();
  });

  if (admission !== null) io.use(admission.authorizeSocket);
  function denied(socket, origin, room) {
    if (admission === null) return false;
    try {
      return admission.isAdmitted(socket, origin, room) !== true;
    } catch {
      return true;
    }
  }

  rtc.events.on('authenticate', (socket, _easyrtcid, appName, _username, _credential, _easyrtcAuthMessage, next) => {
    const origin = socket && socket.handshake && socket.handshake.headers ? socket.handshake.headers.origin : undefined;
    if (denied(socket, origin, appName)) {
      statistics.recordRejectedAdmission();
      return next(new Error('Private admission required'));
    }
    const appErr = guards.authorizeApp(origin, appName);
    if (appErr) statistics.recordRejectedApp();
    next(appErr);
  });

  rtc.events.on('roomLeave', (connectionObj, roomName, next) => {
    const socket = connectionObj && connectionObj.socket;
    if (socket && roomName) {
      socket.leave(`aw-portals:${roomName}`);
      if (socket.data.awPortalsRoom === roomName) {
        socket.data.awPortalsRoom = '';
      }
    }
    statistics.recordRoomLeave();
    rtc.events.defaultListeners.roomLeave(connectionObj, roomName, next);
  });

  rtc.events.on('roomJoin', (connectionObj, roomName, roomParameter, next) => {
    const socket = connectionObj.socket;
    const origin = socket && socket.handshake && socket.handshake.headers ? socket.handshake.headers.origin : undefined;
    if (denied(socket, origin, roomName)) {
      statistics.recordRejectedAdmission();
      return next(new Error('Private admission required'));
    }
    const err = guards.authorizeRoom(origin, roomName);
    if (err) {
      statistics.recordRejectedRoom();
      return next(err);
    }

    rtc.events.defaultListeners.roomJoin(connectionObj, roomName, roomParameter, (joinErr, result) => {
      if (!joinErr) {
        if ((counters.enabled || statsEnabled) && !socket.data.counted) {
          socket.data.counted = true;
          const addr = extractClientAddress(socket.handshake, config.counts.trustProxyHeader);
          counters.recordVisit(roomName, addr);
        }

        const peerId =
          typeof connectionObj.getEasyrtcid === 'function' ? String(connectionObj.getEasyrtcid() || '') : '';
        socket.data.awPortalsRoom = roomName;
        socket.data.awPortalsPeerId = peerId;
        socket.join(`aw-portals:${roomName}`);
        statistics.recordRoomJoin();

        if (!socket.data.awPortalsBound) {
          socket.data.awPortalsBound = true;
          socket.on('aw-portal-sync', () => {
            const activeRoom = socket.data.awPortalsRoom;
            if (!activeRoom) return;
            socket.emit('aw-portal-snapshot', {
              room: activeRoom,
              portals: portalStore.snapshot(activeRoom)
            });
          });
          socket.on('aw-portal-upsert', (rawPortal) => {
            const activeRoom = socket.data.awPortalsRoom;
            const activePeer = socket.data.awPortalsPeerId;
            if (!activeRoom || !activePeer) return;
            const stored = portalStore.upsert(activeRoom, activePeer, rawPortal);
            if (stored) {
              statistics.recordPortalUpsert();
              socket.to(`aw-portals:${activeRoom}`).emit('aw-portal-upsert', stored);
            }
          });
          socket.on('aw-portal-remove', (rawTarget) => {
            const activeRoom = socket.data.awPortalsRoom;
            const activePeer = socket.data.awPortalsPeerId;
            if (!activeRoom || !activePeer) return;
            const removed = portalStore.remove(activeRoom, activePeer, rawTarget);
            if (removed) {
              statistics.recordPortalRemove();
              socket.to(`aw-portals:${activeRoom}`).emit('aw-portal-remove', {
                portalKey: removed.portalKey,
                ownerId: removed.ownerId,
                id: removed.id
              });
            }
          });
        }

        socket.emit('aw-portal-snapshot', {
          room: roomName,
          portals: portalStore.snapshot(roomName)
        });
      } else {
        statistics.recordAuthError();
      }
      next(joinErr, result);
    });
  });

  rtc.events.on('getIceConfig', (connectionObj, next) => {
    try {
      statistics.recordIceRequest();
      const iceServers = buildIceServers({
        host: config.turn.host,
        port: config.turn.port,
        tlsPort: config.turn.tlsPort,
        tlsEnabled: config.turn.tlsEnabled,
        stunUrls: config.turn.stunUrls,
        secret: config.turn.secret,
        clientId: connectionObj.getEasyrtcid(),
        ttlSeconds: config.turn.ttlSeconds
      });
      next(null, iceServers);
    } catch (err) {
      next(err);
    }
  });

  await new Promise((resolve, reject) => {
    rtc.listen(
      null,
      io,
      {
        apiEnable: false,
        demosEnable: false,
        roomDefaultEnable: false,
        sessionEnable: false,
        sessionCookieEnable: false,
        roomMaxConnection: config.capacity,
        logLevel: 'error'
      },
      (err) => {
        if (err) return reject(err);
        server.once('error', reject);
        server.listen(config.listenPort, config.listenHost, () => {
          server.removeListener('error', reject);
          resolve();
        });
      }
    );
  });

  logger.info(
    `a-worlds signalling ready (tls=${config.tls.enabled ? 'on' : 'off'}, rooms=${config.allowedOrigins.size}, capacity=${config.capacity}, turn_tls=${config.turn.tlsEnabled ? 'on' : 'off'})`
  );

  let closing = false;
  async function close() {
    if (closing) return;
    closing = true;
    counters.flush();
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 5000);
      if (typeof timer.unref === 'function') timer.unref();
      io.close(() => {
        server.close(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    });
  }

  return { server, io, config, counters, portalStore, statistics, close };
}

function runHealthcheck() {
  const tls = process.env.SIGNALLING_TLS !== '0';
  const port = Number(process.env.LISTEN_PORT) || 8080;
  const req = (tls ? httpsRequest : httpRequest)(
    {
      host: '127.0.0.1',
      port,
      path: '/health',
      method: 'GET',
      timeout: 4000,
      ...(tls ? { rejectUnauthorized: false } : {})
    },
    (res) => {
      res.resume();
      process.exit(res.statusCode === 200 ? 0 : 1);
    }
  );
  req.on('timeout', () => {
    req.destroy();
    process.exit(1);
  });
  req.on('error', () => process.exit(1));
  req.end();
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  if (process.argv.includes('--healthcheck')) {
    runHealthcheck();
  } else {
    startRelay()
      .then((handle) => {
        const shutdown = () => {
          handle.close().finally(() => process.exit(0));
        };
        process.once('SIGTERM', shutdown);
        process.once('SIGINT', shutdown);
      })
      .catch((err) => {
        console.error('Signalling startup failed:', err.message);
        process.exit(1);
      });
  }
}
