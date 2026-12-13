import { createServer } from 'node:http';

const MAX_BODY_BYTES = 16384;

function sendJson(res, statusCode, body, corsOrigin) {
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff'
  };
  if (corsOrigin) {
    headers['access-control-allow-origin'] = corsOrigin;
    headers['vary'] = 'Origin';
  }
  res.writeHead(statusCode, headers);
  res.end(JSON.stringify(body) + '\n');
}

async function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw Object.assign(new Error('Request body too large.'), { statusCode: 413, code: 'payload_too_large' });
    }
    chunks.push(buf);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw Object.assign(new Error('Malformed JSON body.'), { statusCode: 400, code: 'invalid_json' });
  }
}

/**
 * HTTP handler for opt-in private room challenge issuance (and optional
 * standalone admission check). Returns true if the request was handled, or
 * false so existing routes like GET /health remain untouched.
 */
export function createHttpChallengeHandler(
  gate,
  { challengePath = '/private/challenge', admitPath = null } = {}
) {
  return async function handlePrivateHttp(req, res) {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    if (pathname !== challengePath && (!admitPath || pathname !== admitPath)) {
      return false;
    }

    const origin = req.headers.origin;
    if (req.method === 'OPTIONS') {
      const headers = {
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-allow-headers': 'content-type',
        'vary': 'Origin',
        'cache-control': 'no-store'
      };
      if (origin && typeof gate.isAllowedOrigin === 'function' && gate.isAllowedOrigin(origin)) {
        headers['access-control-allow-origin'] = origin;
      }
      res.writeHead(204, headers);
      res.end();
      return true;
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, code: 'method_not_allowed', message: 'Use POST.' });
      return true;
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, err.statusCode || 400, {
        ok: false,
        code: err.code || 'invalid_json',
        message: err.message
      });
      return true;
    }

    if (pathname === challengePath) {
      const result = gate.issueChallenge({
        origin,
        app: body?.app,
        room: body?.room
      });
      if (!result.ok) {
        sendJson(res, 403, { ok: false, code: result.code, message: result.message });
        return true;
      }
      sendJson(res, 200, { ok: true, challenge: result.challenge }, result.challenge.origin);
      return true;
    }

    const result = await gate.verifyAndAdmit({
      origin,
      app: body?.app,
      room: body?.room,
      token: body?.token,
      proof: body?.proof
    });
    if (!result.ok) {
      sendJson(res, 403, { ok: false, code: result.code, message: result.message });
      return true;
    }
    sendJson(res, 200, { ok: true, admission: result.admission }, result.admission.origin);
    return true;
  };
}

/**
 * Socket.IO middleware for private rooms. Sockets connecting to public rooms
 * without privateRoom auth pass straight through without alteration.
 */
export function createSocketIoMiddleware(gate) {
  return async function awPrivateSocketMiddleware(socket, next) {
    try {
      const auth = socket.handshake?.auth;
      const requestedApp = auth?.app;
      const requestedRoom = auth?.room;
      const isPrivateTarget =
        Boolean(auth?.privateInvite) ||
        gate.isPrivateApp(requestedApp) ||
        gate.isPrivateRoom(requestedApp, requestedRoom);

      if (!isPrivateTarget) {
        return next();
      }

      const origin = socket.handshake?.headers?.origin;
      const result = await gate.verifyAndAdmit({
        origin,
        app: requestedApp,
        room: requestedRoom,
        token: auth?.token,
        proof: auth?.proof
      });
      if (!result.ok) {
        const err = new Error(result.code);
        err.data = { code: result.code, message: result.message };
        return next(err);
      }

      socket.data ??= {};
      socket.data.awPrivateAdmission = result.admission;
      return next();
    } catch {
      return next(new Error('admission_error'));
    }
  };
}

/**
 * EasyRTC authenticate + roomJoin hooks modeled on relay.mjs.
 * Public apps/rooms delegate directly to publicAuthenticate/publicRoomJoin so
 * live public rooms are completely isolated and unaffected.
 */
export function createEasyRtcHooks(
  gate,
  { publicAuthenticate, publicRoomJoin, privateRoomJoin } = {}
) {
  if (typeof publicAuthenticate !== 'function' || typeof publicRoomJoin !== 'function' || typeof privateRoomJoin !== 'function') {
    throw new Error('publicAuthenticate, publicRoomJoin and privateRoomJoin delegates are required.');
  }

  async function authenticate(socket, id, app, user, credential, msg, next) {
    if (!gate.isPrivateApp(app)) {
      return publicAuthenticate(socket, id, app, user, credential, msg, next);
    }

    try {
      const origin = socket.handshake?.headers?.origin;
      const existing = socket.data?.awPrivateAdmission;
      if (existing) {
        if (existing.app !== app || existing.origin !== origin || gate.now() >= existing.expiresAt) {
          return next(new Error('admission_invalid'));
        }
        return next(null);
      }

      const targetRoom = credential?.room;
      const result = await gate.verifyAndAdmit({
        origin,
        app,
        room: targetRoom,
        token: credential?.token,
        proof: credential?.proof
      });
      if (!result.ok) {
        return next(new Error(result.code));
      }
      socket.data ??= {};
      socket.data.awPrivateAdmission = result.admission;
      return next(null);
    } catch {
      return next(new Error('admission_error'));
    }
  }

  function roomJoin(conn, room, params, next) {
    const socket = conn?.socket;
    const app = typeof conn?.getAppName === 'function' ? conn.getAppName() : params?.app;
    const admission = socket?.data?.awPrivateAdmission;
    const targetIsPrivate = gate.isPrivateApp(app) || gate.isPrivateRoom(app, room);

    if (!targetIsPrivate && !admission) {
      return publicRoomJoin(conn, room, params, next);
    }

    const origin = socket?.handshake?.headers?.origin;
    if (!admission) {
      return next(new Error('private_admission_required'));
    }
    if (!gate.isAdmissionActive(admission, { origin, app, room })) {
      return next(new Error('private_admission_mismatch_or_expired'));
    }
    // EasyRTC requires a real connectionRoomObj and a room delta after authorization.
    return privateRoomJoin(conn, room, params, next);
  }

  return { authenticate, roomJoin };
}

/**
 * Isolated local HTTP server demonstrating the challenge + admission middleware
 * alongside a standard GET /health endpoint. Never binds publicly by default.
 */
export function createPrivateAdmissionServer({ gate, host = '127.0.0.1', port = 0 }) {
  const handlePrivate = createHttpChallengeHandler(gate, {
    challengePath: '/private/challenge',
    admitPath: '/private/admit'
  });

  const server = createServer(async (req, res) => {
    try {
      if (await handlePrivate(req, res)) return;
      if (req.url === '/health' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('ok\n');
        return;
      }
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('not found\n');
    } catch {
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, code: 'internal_error', message: 'Internal server error.' });
      }
    }
  });

  return {
    server,
    start() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          const addr = server.address();
          resolve({ host: addr.address, port: addr.port, baseUrl: `http://${addr.address}:${addr.port}` });
        });
      });
    },
    stop() {
      return new Promise((resolve) => server.close(() => resolve()));
    }
  };
}
