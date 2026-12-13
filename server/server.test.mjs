import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  loadConfig,
  parseAllowedOrigins,
  readSecretFile,
  validateHostname
} from './signalling/config.mjs';
import {
  buildIceServers,
  buildTurnCredentials,
  verifyTurnCredential
} from './signalling/ice.mjs';
import { createCounterStore } from './signalling/counters.mjs';
import {
  createOriginGuards,
  createRequestHandler,
  extractClientAddress,
  startRelay
} from './signalling/relay.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const VALID_SECRET = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const FAKE_CERT = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n';
const FAKE_KEY = '-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----\n';

function makeTempFiles(files) {
  const dir = mkdtempSync(join(tmpdir(), 'aw-server-test-'));
  const paths = {};
  for (const [name, content] of Object.entries(files)) {
    const full = join(dir, name);
    writeFileSync(full, content, 'utf8');
    paths[name] = full;
  }
  return {
    dir,
    paths,
    cleanup() {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

test('config fails closed when required origins, TURN host, secret, or TLS certs are missing', () => {
  const tmp = makeTempFiles({
    'turn.secret': VALID_SECRET + '\n',
    'cert.pem': FAKE_CERT,
    'key.pem': FAKE_KEY
  });
  try {
    const baseEnv = {
      ALLOWED_ORIGINS: 'hub=https://hub.example.org,garden=https://garden.example.org',
      TURN_HOST: 'turn.example.org',
      TURN_SECRET_FILE: tmp.paths['turn.secret'],
      TLS_CERT_FILE: tmp.paths['cert.pem'],
      TLS_KEY_FILE: tmp.paths['key.pem']
    };

    assert.throws(() => loadConfig({ ...baseEnv, ALLOWED_ORIGINS: '' }), /ALLOWED_ORIGINS/);
    assert.throws(() => loadConfig({ ...baseEnv, TURN_HOST: '' }), /TURN_HOST/);
    assert.throws(() => loadConfig({ ...baseEnv, TURN_SECRET_FILE: join(tmp.dir, 'missing') }), /TURN shared secret/);
    assert.throws(() => loadConfig({ ...baseEnv, TLS_CERT_FILE: join(tmp.dir, 'missing') }), /TLS certificate/);
    assert.throws(() => loadConfig({ ...baseEnv, TLS_KEY_FILE: join(tmp.dir, 'missing') }), /TLS private key/);

    // Valid two-origin config with TLS enabled by default
    const cfg = loadConfig(baseEnv);
    assert.equal(cfg.tls.enabled, true);
    assert.equal(cfg.turn.tlsEnabled, true);
    assert.equal(cfg.allowedOrigins.size, 2);
    assert.equal(cfg.allowedOrigins.get('https://hub.example.org'), 'hub');
    assert.equal(cfg.allowedOrigins.get('https://garden.example.org'), 'garden');
    assert.equal(cfg.counts.file, '');
    assert.equal(cfg.counts.trustProxyHeader, '');
  } finally {
    tmp.cleanup();
  }
});

test('parseAllowedOrigins enforces strict HTTPS, 1:1 room isolation, and rejects paths/credentials/placeholders', () => {
  assert.throws(() => parseAllowedOrigins('hub=http://hub.example.org'), /https/);
  assert.throws(() => parseAllowedOrigins('hub=https://hub.example.org/world'), /bare origin/);
  assert.throws(() => parseAllowedOrigins('hub=https://hub.example.org/'), /bare origin/);
  assert.throws(() => parseAllowedOrigins('hub=https://user:pass@hub.example.org'), /credentials/);
  assert.throws(() => parseAllowedOrigins('hub=https://<your-domain>'), /Invalid origin/);
  assert.throws(
    () => parseAllowedOrigins('hub=https://same.example.org,garden=https://same.example.org'),
    /Duplicate origin/
  );
  assert.throws(
    () => parseAllowedOrigins('hub=https://a.example.org,hub=https://b.example.org'),
    /Duplicate room/
  );

  // Loopback HTTP requires explicit opt-in and never permits non-loopback HTTP
  assert.throws(() => parseAllowedOrigins('hub=http://127.0.0.1:28080'), /https/);
  const local = parseAllowedOrigins('hub=http://127.0.0.1:28080,garden=http://localhost:28081', {
    allowInsecureLoopback: true
  });
  assert.equal(local.get('http://127.0.0.1:28080'), 'hub');
  assert.equal(local.get('http://localhost:28081'), 'garden');
  assert.throws(
    () => parseAllowedOrigins('hub=http://hub.example.org', { allowInsecureLoopback: true }),
    /https/
  );
});

test('readSecretFile rejects short, placeholder, whitespace, or low-entropy secrets', () => {
  const readMem = (val) => () => val;
  assert.throws(() => readSecretFile('/x', { readFile: readMem('short-secret') }), /at least 32/);
  assert.throws(() => readSecretFile('/x', { readFile: readMem('CHANGE_ME_' + 'x'.repeat(30)) }), /placeholder/);
  assert.throws(() => readSecretFile('/x', { readFile: readMem('a'.repeat(40)) }), /entropy/);
  assert.throws(() => readSecretFile('/x', { readFile: readMem('validprefix1234567890 invalid suffix12345') }), /whitespace/);
  assert.equal(readSecretFile('/x', { readFile: readMem(VALID_SECRET + '\r\n') }), VALID_SECRET);
  assert.throws(() => validateHostname('CHANGE_ME.example.org', 'TURN_HOST'), /invalid/);
});

test('TURN REST HMAC credentials verify cleanly and reject expiry or tampering', () => {
  const now = 1_760_000_000;
  const creds = buildTurnCredentials({
    secret: VALID_SECRET,
    clientId: 'peer_123!@#',
    ttlSeconds: 600,
    nowSeconds: now
  });
  assert.equal(creds.expiresAt, now + 600);
  assert.equal(creds.username, `${now + 600}:peer_123`);

  assert.deepEqual(
    verifyTurnCredential({ secret: VALID_SECRET, username: creds.username, credential: creds.credential, nowSeconds: now + 599 }),
    { valid: true, reason: 'ok', expiresAt: now + 600, clientId: 'peer_123' }
  );
  assert.equal(
    verifyTurnCredential({ secret: VALID_SECRET, username: creds.username, credential: creds.credential, nowSeconds: now + 600 }).reason,
    'expired'
  );
  assert.equal(
    verifyTurnCredential({ secret: 'z'.repeat(32) + '1234', username: creds.username, credential: creds.credential, nowSeconds: now }).reason,
    'bad-signature'
  );

  const iceWithTls = buildIceServers({
    host: 'turn.example.org',
    port: 3478,
    tlsPort: 5349,
    tlsEnabled: true,
    secret: VALID_SECRET,
    clientId: 'abc',
    ttlSeconds: 3600,
    nowSeconds: now
  });
  assert.equal(iceWithTls.length, 2);
  assert.deepEqual(iceWithTls[0].urls, ['stun:turn.example.org:3478']);
  assert.deepEqual(iceWithTls[1].urls, [
    'turn:turn.example.org:3478?transport=udp',
    'turn:turn.example.org:3478?transport=tcp',
    'turns:turn.example.org:5349?transport=tcp'
  ]);

  const icePlain = buildIceServers({
    host: '127.0.0.1',
    port: 23478,
    tlsEnabled: false,
    secret: VALID_SECRET,
    clientId: 'abc',
    nowSeconds: now
  });
  assert.equal(icePlain[1].urls.some((u) => u.startsWith('turns:')), false);
});

test('privacy counter store persists only aggregate counts, never IPs, and rotates daily salt', () => {
  const noop = createCounterStore();
  assert.equal(noop.enabled, false);
  noop.recordVisit('hub', '203.0.113.10');

  const tmp = makeTempFiles({});
  try {
    const file = join(tmp.dir, 'counts.json');
    let currentTime = new Date('2026-12-13T23:59:00Z');
    const store = createCounterStore({
      file,
      timeZone: 'UTC',
      now: () => currentTime,
      writeDelayMs: 60_000
    });
    store.recordVisit('hub', '203.0.113.10');
    store.recordVisit('hub', '203.0.113.10');
    store.recordVisit('hub', '203.0.113.11');
    store.recordVisit('garden', '203.0.113.10');

    // Midnight rollover resets ephemeral daily dedupe key
    currentTime = new Date('2026-12-14T00:01:00Z');
    store.recordVisit('hub', '203.0.113.10');
    store.flush();

    const raw = readFileSync(file, 'utf8');
    assert.equal(raw.includes('203.0.113'), false);
    const parsed = JSON.parse(raw);
    assert.equal(parsed.total.hub.visits, 4);
    assert.equal(parsed.total.garden.visits, 1);
    assert.equal(parsed.days['2026-12-13'].hub.visits, 3);
    assert.equal(parsed.days['2026-12-13'].hub.unique, 2);
    assert.equal(parsed.days['2026-12-13'].garden.unique, 1);
    assert.equal(parsed.days['2026-12-14'].hub.unique, 1);
  } finally {
    tmp.cleanup();
  }
});

test('origin guards enforce two-origin app and room isolation plus capacity', () => {
  const cfg = {
    capacity: 2,
    allowedOrigins: new Map([
      ['https://hub.example.org', 'hub'],
      ['https://garden.example.org', 'garden']
    ])
  };
  const guards = createOriginGuards(cfg);

  assert.equal(guards.allowRequest('https://hub.example.org', 0), true);
  assert.equal(guards.allowRequest('https://garden.example.org', 3), true);
  assert.equal(guards.allowRequest('https://hub.example.org', 4), false);
  assert.equal(guards.allowRequest('https://evil.example.org', 0), false);
  assert.equal(guards.allowRequest(undefined, 0), false);

  assert.equal(guards.authorizeApp('https://hub.example.org', 'hub'), null);
  assert.ok(guards.authorizeApp('https://hub.example.org', 'garden') instanceof Error);
  assert.ok(guards.authorizeApp('https://garden.example.org', 'hub') instanceof Error);

  assert.equal(guards.authorizeRoom('https://hub.example.org', 'hub'), null);
  assert.ok(guards.authorizeRoom('https://hub.example.org', 'garden') instanceof Error);
  assert.ok(guards.authorizeRoom('https://hub.example.org', 'default') instanceof Error);

  assert.equal(
    extractClientAddress({ address: '127.0.0.1', headers: { 'x-forwarded-for': '198.51.100.7, 10.0.0.1' } }, ''),
    '127.0.0.1'
  );
  assert.equal(
    extractClientAddress({ address: '127.0.0.1', headers: { 'x-forwarded-for': '198.51.100.7, 10.0.0.1' } }, 'x-forwarded-for'),
    '198.51.100.7'
  );
});

test('startRelay enforces /health, EasyRTC hardening options, isolation hooks, and silent privacy logging', async () => {
  const tmp = makeTempFiles({ 'turn.secret': VALID_SECRET });
  const logs = [];
  const handlers = new Map();
  let listenOpts = null;

  class MockIO {
    constructor(httpServer, opts) {
      this.httpServer = httpServer;
      this.opts = opts;
      this.engine = { clientsCount: 0 };
    }
    close(cb) {
      if (cb) cb();
    }
  }

  const mockRtc = {
    events: {
      on(name, fn) {
        handlers.set(name, fn);
      },
      defaultListeners: {
        roomJoin(_conn, _room, _params, next) {
          next(null, { ok: true });
        }
      }
    },
    listen(_app, _io, opts, cb) {
      listenOpts = opts;
      cb(null);
    }
  };

  try {
    const relay = await startRelay({
      config: {
        ...loadConfig({
          ALLOWED_ORIGINS: 'hub=https://hub.example.org,garden=https://garden.example.org',
          LISTEN_HOST: '127.0.0.1',
          LISTEN_PORT: '28080',
          SIGNALLING_TLS: '0',
          TURN_HOST: 'turn.example.org',
          TURN_SECRET_FILE: tmp.paths['turn.secret']
        }),
        listenPort: 0
      },
      ServerClass: MockIO,
      rtcModule: mockRtc,
      logger: {
        info: (msg) => logs.push(msg),
        error: (msg) => logs.push(msg)
      }
    });

    try {
      const addr = relay.server.address();
      const getPath = (path, method = 'GET') =>
        new Promise((resolve, reject) => {
          const req = httpRequest({ host: '127.0.0.1', port: addr.port, path, method }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => { body += chunk; });
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
          });
          req.on('error', reject);
          req.end();
        });

      const ok = await getPath('/health');
      assert.equal(ok.status, 200);
      assert.equal(ok.body, 'ok\n');
      assert.equal(ok.headers['cache-control'], 'no-store');
      assert.equal(ok.headers['x-content-type-options'], 'nosniff');

      const head = await getPath('/health', 'HEAD');
      assert.equal(head.status, 200);
      assert.equal(head.body, '');

      const miss = await getPath('/easyrtc/easyrtc.js');
      assert.equal(miss.status, 404);

      assert.equal(listenOpts.apiEnable, false);
      assert.equal(listenOpts.demosEnable, false);
      assert.equal(listenOpts.roomDefaultEnable, false);
      assert.equal(listenOpts.sessionEnable, false);
      assert.equal(listenOpts.sessionCookieEnable, false);

      // Verify EasyRTC authenticate and roomJoin isolation
      await new Promise((resolve) => {
        handlers.get('authenticate')(
          { handshake: { headers: { origin: 'https://hub.example.org' } } },
          'p1',
          'garden',
          null,
          null,
          null,
          (err) => {
            assert.ok(err instanceof Error);
            resolve();
          }
        );
      });

      await new Promise((resolve) => {
        handlers.get('roomJoin')(
          { socket: { handshake: { headers: { origin: 'https://hub.example.org' } }, data: {} } },
          'garden',
          {},
          (err) => {
            assert.ok(err instanceof Error);
            resolve();
          }
        );
      });

      // Verify ICE credential generation hook
      await new Promise((resolve, reject) => {
        handlers.get('getIceConfig')({ getEasyrtcid: () => 'peer42' }, (err, ice) => {
          if (err) return reject(err);
          const check = verifyTurnCredential({
            secret: VALID_SECRET,
            username: ice[1].username,
            credential: ice[1].credential
          });
          assert.equal(check.valid, true);
          assert.equal(check.clientId, 'peer42');
          resolve();
        });
      });

      // Logs must never leak the TURN secret
      assert.equal(logs.join('\n').includes(VALID_SECRET), false);
    } finally {
      await relay.close();
    }
  } finally {
    tmp.cleanup();
  }
});

test('turn/start-turn.sh fails closed and generates hardened 0600 coturn config without leaking secrets', () => {
  const startTurn = join(HERE, 'turn', 'start-turn.sh');
  const tmp = makeTempFiles({
    'turn.secret': VALID_SECRET + '\n',
    'short.secret': 'too-short\n',
    'cert.pem': FAKE_CERT,
    'key.pem': FAKE_KEY
  });

  const runTurn = (env) =>
    execFileSync('/bin/sh', [startTurn], {
      env: { PATH: process.env.PATH, TURN_DRY_RUN: '1', ...env },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });

  try {
    const confPath = join(tmp.dir, 'turnserver.conf');

    // Missing realm
    assert.throws(() => runTurn({ TURN_SECRET_FILE: tmp.paths['turn.secret'], TURN_CONF_PATH: confPath }));
    // Short secret
    assert.throws(() => runTurn({ TURN_REALM: 'turn.example.org', TURN_SECRET_FILE: tmp.paths['short.secret'], TURN_CONF_PATH: confPath }));
    // Missing TLS certs when TURN_TLS defaults to 1
    assert.throws(() => runTurn({ TURN_REALM: 'turn.example.org', TURN_SECRET_FILE: tmp.paths['turn.secret'], TURN_CERT_FILE: join(tmp.dir, 'nope'), TURN_CONF_PATH: confPath }));
    // Invalid log mode
    assert.throws(() => runTurn({ TURN_REALM: 'turn.example.org', TURN_SECRET_FILE: tmp.paths['turn.secret'], TURN_TLS: '0', TURN_LOG_MODE: 'verbose', TURN_CONF_PATH: confPath }));

    // Valid production config with TLS + silent privacy logs + SSRF blocks
    const out = runTurn({
      TURN_REALM: 'turn.example.org',
      TURN_SECRET_FILE: tmp.paths['turn.secret'],
      TURN_CERT_FILE: tmp.paths['cert.pem'],
      TURN_KEY_FILE: tmp.paths['key.pem'],
      TURN_CONF_PATH: confPath
    });
    assert.equal(out.includes(VALID_SECRET), false);
    assert.equal(statSync(confPath).mode & 0o777, 0o600);

    const conf = readFileSync(confPath, 'utf8');
    assert.match(conf, /^use-auth-secret$/m);
    assert.match(conf, new RegExp(`^static-auth-secret=${VALID_SECRET}$`, 'm'));
    assert.match(conf, /^tls-listening-port=5349$/m);
    assert.match(conf, /^denied-peer-ip=127\.0\.0\.0-127\.255\.255\.255$/m);
    assert.match(conf, /^denied-peer-ip=10\.0\.0\.0-10\.255\.255\.255$/m);
    assert.match(conf, /^denied-peer-ip=169\.254\.0\.0-169\.254\.255\.255$/m);
    assert.match(conf, /^denied-peer-ip=::1$/m);
    assert.match(conf, /^simple-log$/m);
    assert.match(conf, /^log-file=\/dev\/null$/m);
    assert.match(conf, /^no-stdout-log$/m);
    assert.match(conf, /^unauthorized-ratelimit=enforce$/m);
    assert.equal(conf.includes('no-dtls'), false);
    assert.equal(conf.includes('no-cli'), false);

    // Local loopback test mode allows loopback peers while still denying private LANs
    const localConfPath = join(tmp.dir, 'turn-local.conf');
    runTurn({
      TURN_REALM: 'turn.local',
      TURN_SECRET_FILE: tmp.paths['turn.secret'],
      TURN_TLS: '0',
      TURN_ALLOW_LOOPBACK_PEERS: '1',
      TURN_CONF_PATH: localConfPath
    });
    const localConf = readFileSync(localConfPath, 'utf8');
    assert.match(localConf, /^allow-loopback-peers$/m);
    assert.ok(localConf.includes("relay-ip=127.0.0.1"));
    assert.match(localConf, /^no-tls$/m);
    assert.match(localConf, /^denied-peer-ip=10\.0\.0\.0-10\.255\.255\.255$/m);
    assert.equal(localConf.includes('denied-peer-ip=127.0.0.0'), false);
  } finally {
    tmp.cleanup();
  }
});

test('compose.yml, Containerfile, and .env.example preserve hardening and fail-closed defaults', () => {
  const compose = readFileSync(join(HERE, 'compose.yml'), 'utf8');
  const containerfile = readFileSync(join(HERE, 'signalling', 'Containerfile'), 'utf8');
  const turnContainerfile = readFileSync(join(HERE, 'turn', 'Containerfile'), 'utf8');
  const envExample = readFileSync(join(HERE, '.env.example'), 'utf8');

  // No default public deployment or fixed credentials
  for (const text of [compose, containerfile, envExample]) {
    assert.equal(text.includes('arteeh.com'), false);
  }

  // Fail-closed required vars in compose
  assert.match(compose, /\$\{ALLOWED_ORIGINS:\?/);
  assert.match(compose, /\$\{TURN_HOST:\?/);
  assert.match(compose, /\$\{TURN_REALM:\?/);

  // Localhost-only default bindings so unconfigured stacks do not expose external ports
  assert.match(compose, /\$\{SIGNALLING_BIND_IP:-127\.0\.0\.1\}/);
  assert.match(compose, /\$\{TURN_BIND_IP:-127\.0\.0\.1\}/);

  // Container hardening and pinned coturn 4.19.2-r0
  assert.match(turnContainerfile, /^FROM docker\.io\/coturn\/coturn:4\.19\.2-r0$/m);
  assert.match(turnContainerfile, /^USER nobody$/m);
  assert.equal((compose.match(/read_only:\s*true/g) || []).length, 2);
  assert.equal((compose.match(/no-new-privileges:true/g) || []).length, 2);
  assert.equal((compose.match(/-\s*ALL/g) || []).length, 2);
  assert.match(compose, /-\s*NET_BIND_SERVICE/);
  assert.equal(compose.includes('--no-dtls'), false);
  assert.equal(compose.includes('--no-cli'), false);

  assert.match(containerfile, /^USER node$/m);
  assert.match(containerfile, /--ignore-scripts/);
});
