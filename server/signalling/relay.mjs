import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.mjs';
import { buildIceServers } from './ice.mjs';
import { createCounterStore } from './counters.mjs';

export function createRequestHandler() {
  return function handleRequest(req, res) {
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
  const counters = createCounterStore({
    file: config.counts.file,
    timeZone: config.counts.timeZone,
    onError(err) {
      logger.error('Could not save anonymous counts:', err.code || err.message);
    }
  });

  const SocketIOServer = ServerClass || (await import('socket.io')).Server;
  const rtc = rtcModule || (await import('open-easyrtc')).default;

  const publicRequest = createRequestHandler();
  if (admission !== null && ['handleHttp', 'authorizeSocket', 'isAdmitted'].some(k => typeof admission[k] !== 'function')) {
    throw new Error('Incomplete private room admission adapter');
  }
  const handleRequest = admission === null ? publicRequest : async (req, res) => {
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

  const io = new SocketIOServer(server, {
    serveClient: false,
    maxHttpBufferSize: config.maxHttpBufferSize,
    cors: {
      origin: [...config.allowedOrigins.keys()],
      methods: ['GET', 'POST']
    },
    allowRequest(req, done) {
      const origin = req && req.headers ? req.headers.origin : undefined;
      done(null, guards.allowRequest(origin, io.engine.clientsCount));
    }
  });

  if (admission !== null) io.use(admission.authorizeSocket);
  function denied(socket, origin, room) {
    if (admission === null) return false;
    try { return admission.isAdmitted(socket, origin, room) !== true; }
    catch { return true; }
  }

  // Strict per-origin isolation: each allowed origin maps to its own EasyRTC application and room.
  rtc.events.on('authenticate', (socket, easyrtcid, appName, username, credential, easyrtcAuthMessage, next) => {
    const origin = socket && socket.handshake && socket.handshake.headers ? socket.handshake.headers.origin : undefined;
    if (denied(socket, origin, appName)) return next(new Error('Private admission required'));
    next(guards.authorizeApp(origin, appName));
  });

  rtc.events.on('roomJoin', (connectionObj, roomName, roomParameter, next) => {
    const socket = connectionObj.socket;
    const origin = socket && socket.handshake && socket.handshake.headers ? socket.handshake.headers.origin : undefined;
    if (denied(socket, origin, roomName)) return next(new Error('Private admission required'));
    const err = guards.authorizeRoom(origin, roomName);
    if (err) return next(err);

    rtc.events.defaultListeners.roomJoin(connectionObj, roomName, roomParameter, (joinErr, result) => {
      if (!joinErr && counters.enabled && !socket.data.counted) {
        socket.data.counted = true;
        const addr = extractClientAddress(socket.handshake, config.counts.trustProxyHeader);
        counters.recordVisit(roomName, addr);
      }
      next(joinErr, result);
    });
  });

  rtc.events.on('getIceConfig', (connectionObj, next) => {
    try {
      const iceServers = buildIceServers({
        host: config.turn.host,
        port: config.turn.port,
        tlsPort: config.turn.tlsPort,
        tlsEnabled: config.turn.tlsEnabled,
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

  return { server, io, config, counters, close };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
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
