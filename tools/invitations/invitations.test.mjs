import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import * as nip17 from 'nostr-tools/nip17';
import * as nip19 from 'nostr-tools/nip19';

import {
  assertNoSecretInArgv,
  generateKeypair,
  loadSecretKeyFromFile,
  saveSecretKeyToFile
} from './lib/keys.mjs';
import {
  INVITE_ENVELOPE_SCHEMA,
  createAdmissionProof,
  createInviteToken,
  createNip17Invite,
  unwrapNip17Invite
} from './lib/invite.mjs';
import { createFileReplayStore } from './lib/replay-store.mjs';
import { createAdmissionGate } from './lib/admission.mjs';
import {
  createEasyRtcHooks,
  createPrivateAdmissionServer,
  createSocketIoMiddleware
} from './lib/middleware.mjs';
import {
  fetchInvitesFromRelays,
  publishToRelays,
  validateExplicitRelays
} from './lib/relay.mjs';
import { createLocalStore } from './lib/local-store.mjs';
import { runCli } from './cli.mjs';

const ORIGIN = 'https://private.example.test';
const APP = 'private-hub';
const ROOM = 'private:lounge-1';

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'aw-invites-test-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Minimal RFC 6455 loopback mock Nostr relay (NIP-01 EVENT/REQ/OK/EOSE) for offline tests.
function encodeWsTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  }
  if (payload.length < 65536) {
    const hdr = Buffer.alloc(4);
    hdr[0] = 0x81;
    hdr[1] = 126;
    hdr.writeUInt16BE(payload.length, 2);
    return Buffer.concat([hdr, payload]);
  }
  const hdr = Buffer.alloc(10);
  hdr[0] = 0x81;
  hdr[1] = 127;
  hdr.writeBigUInt64BE(BigInt(payload.length), 2);
  return Buffer.concat([hdr, payload]);
}

function decodeWsFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const b0 = buffer[offset];
    const b1 = buffer[offset + 1];
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let pos = offset + 2;
    if (len === 126) {
      if (pos + 2 > buffer.length) break;
      len = buffer.readUInt16BE(pos);
      pos += 2;
    } else if (len === 127) {
      if (pos + 8 > buffer.length) break;
      len = Number(buffer.readBigUInt64BE(pos));
      pos += 8;
    }
    const maskLen = masked ? 4 : 0;
    if (pos + maskLen + len > buffer.length) break;
    let data = Buffer.from(buffer.subarray(pos + maskLen, pos + maskLen + len));
    if (masked) {
      const mask = buffer.subarray(pos, pos + 4);
      for (let i = 0; i < data.length; i += 1) {
        data[i] ^= mask[i % 4];
      }
    }
    frames.push({ opcode, data });
    offset = pos + maskLen + len;
  }
  return { frames, rest: buffer.subarray(offset) };
}

async function startMockNostrRelay() {
  const stored = [];
  const sockets = new Set();
  const server = createServer((_req, res) => {
    res.writeHead(426);
    res.end('Upgrade required');
  });

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    const accept = createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    sockets.add(socket);
    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const { frames, rest } = decodeWsFrames(buf);
      buf = rest;
      for (const frame of frames) {
        if (frame.opcode === 0x8) {
          socket.end();
          return;
        }
        if (frame.opcode !== 0x1) continue;
        const msg = JSON.parse(frame.data.toString('utf8'));
        if (msg[0] === 'EVENT') {
          const evt = msg[1];
          stored.push(evt);
          socket.write(encodeWsTextFrame(JSON.stringify(['OK', evt.id, true, ''])));
        } else if (msg[0] === 'REQ') {
          const subId = msg[1];
          const filter = msg[2] || {};
          for (const evt of stored) {
            const kindMatch = !filter.kinds || filter.kinds.includes(evt.kind);
            const pMatch =
              !filter['#p'] ||
              evt.tags.some((t) => t[0] === 'p' && filter['#p'].includes(t[1]));
            if (kindMatch && pMatch) {
              socket.write(encodeWsTextFrame(JSON.stringify(['EVENT', subId, evt])));
            }
          }
          socket.write(encodeWsTextFrame(JSON.stringify(['EOSE', subId])));
        }
      }
    });
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `ws://127.0.0.1:${port}`,
    stored,
    async stop() {
      for (const s of sockets) s.destroy();
      await new Promise((resolve) => server.close(() => resolve()));
    }
  };
}

function captureCli(argv, stdinText = '') {
  let out = '';
  const stdout = new Writable({
    write(chunk, _enc, cb) {
      out += chunk.toString('utf8');
      cb();
    }
  });
  const stdin = Readable.from(stdinText ? [stdinText] : []);
  return runCli(argv, { stdin, stdout }).then((code) => ({ code, out }));
}

test('CLI refuses secret keys on command line and refuses home-relative paths', async () => {
  const kp = generateKeypair();
  const nsec = nip19.nsecEncode(kp.secretKey);

  assert.throws(() => assertNoSecretInArgv(['create', '--nsec', nsec]), /Refusing secret key flag/);
  assert.throws(() => assertNoSecretInArgv(['create', '--key-file', nsec]), /Refusing nsec secret key/);
  assert.throws(() => assertNoSecretInArgv(['pubkey', '--secret-key=deadbeef']), /Refusing secret key flag/);

  await assert.rejects(
    () => captureCli(['keygen', '--out-key-file', '~/should-fail.key']),
    /Refusing home-relative/
  );
});

test('keygen writes 0600 file and never prints secret key; pubkey reads from stdin', async () => {
  await withTempDir(async (dir) => {
    const keyFile = join(dir, 'alice.key');
    const res = await captureCli(['keygen', '--out-key-file', keyFile]);
    assert.equal(res.code, 0);
    assert.equal(res.out.includes('nsec1'), false);
    const parsed = JSON.parse(res.out);
    assert.match(parsed.pubkey, /^[0-9a-f]{64}$/);
    assert.match(parsed.npub, /^npub1/);

    const st = await stat(keyFile);
    assert.equal(st.mode & 0o777, 0o600);

    const loaded = await loadSecretKeyFromFile(keyFile);
    const nsec = nip19.nsecEncode(loaded);
    const fromStdin = await captureCli(['pubkey', '--key-stdin'], nsec + '\n');
    assert.equal(fromStdin.code, 0);
    assert.equal(JSON.parse(fromStdin.out).pubkey, parsed.pubkey);
    assert.equal(fromStdin.out.includes('nsec1'), false);
  });
});

test('NIP-17 gift wrap hides sender/payload on wire and rejects tampering, wrong recipient, and re-wrap spoofing', () => {
  const alice = generateKeypair();
  const bob = generateKeypair();
  const mallory = generateKeypair();
  const nowSec = 1765584000;

  const created = createNip17Invite({
    issuerSecretKey: alice.secretKey,
    recipientPubkey: bob.npub,
    origin: ORIGIN,
    app: APP,
    room: ROOM,
    note: 'Secret tea party',
    ttlSec: 300,
    nowSec
  });

  // Outer kind 1059 gift wrap must use ephemeral throwaway key and hide sender + room + note.
  assert.equal(created.giftWrap.kind, 1059);
  assert.notEqual(created.giftWrap.pubkey, alice.pubkey);
  assert.deepEqual(created.giftWrap.tags, [['p', bob.pubkey]]);
  assert.equal(created.giftWrap.content.includes(ROOM), false);
  assert.equal(created.giftWrap.content.includes(alice.pubkey), false);
  assert.equal(created.giftWrap.content.includes('Secret tea party'), false);

  // Legitimate recipient unwraps cleanly.
  const unwrapped = unwrapNip17Invite(created.giftWrap, bob.secretKey, {
    expectedIssuer: alice.pubkey,
    nowSec
  });
  assert.equal(unwrapped.ok, true);
  assert.equal(unwrapped.claims.issuer, alice.pubkey);
  assert.equal(unwrapped.claims.recipient, bob.pubkey);
  assert.equal(unwrapped.claims.room, ROOM);
  assert.equal(unwrapped.envelope.note, 'Secret tea party');

  // Mallory cannot unwrap Bob's gift wrap.
  const wrongKey = unwrapNip17Invite(created.giftWrap, mallory.secretKey, { nowSec });
  assert.equal(wrongKey.ok, false);
  assert.equal(wrongKey.code, 'unwrap_failed');

  // Tampered outer wrap fails signature verification.
  const tamperedWrap = { ...created.giftWrap, created_at: created.giftWrap.created_at + 1 };
  const tamperedRes = unwrapNip17Invite(tamperedWrap, bob.secretKey, { nowSec });
  assert.equal(tamperedRes.ok, false);
  assert.equal(tamperedRes.code, 'invalid_gift_wrap_sig');

  // Mallory cannot re-wrap Alice's token inside Mallory's NIP-17 DM to Bob.
  const spoofedWrap = nip17.wrapEvent(
    mallory.secretKey,
    { publicKey: bob.pubkey },
    JSON.stringify(created.envelope),
    'Spoofed',
    undefined,
    nowSec
  );
  const spoofedRes = unwrapNip17Invite(spoofedWrap, bob.secretKey, { nowSec });
  assert.equal(spoofedRes.ok, false);
  assert.equal(spoofedRes.code, 'issuer_seal_mismatch');

  // Envelope containing disallowed telemetry (movement/voice/visitHistory) is rejected.
  const badEnvelope = { ...created.envelope, visitHistory: ['https://arteeh.com'] };
  const badWrap = nip17.wrapEvent(
    alice.secretKey,
    { publicKey: bob.pubkey },
    JSON.stringify(badEnvelope),
    'Bad',
    undefined,
    nowSec
  );
  const badRes = unwrapNip17Invite(badWrap, bob.secretKey, { nowSec });
  assert.equal(badRes.ok, false);
  assert.equal(badRes.code, 'disallowed_payload_field');
});

test('Admission gate enforces recipient binding, forwarded invite rejection, expiry, atomic concurrent replay, and durability across restarts', async () => {
  await withTempDir(async (dir) => {
    const alice = generateKeypair();
    const bob = generateKeypair();
    const mallory = generateKeypair();
    const untrusted = generateKeypair();
    let clock = 1765584000;

    const replayDir = join(dir, 'replay');
    const replayStore = await createFileReplayStore(replayDir);

    // Public room collision must fail closed.
    assert.throws(
      () =>
        createAdmissionGate({
          privateRooms: [{ origin: ORIGIN, app: 'hub', room: 'hub', trustedIssuers: [alice.pubkey] }],
          publicRooms: new Set(['hub']),
          replayStore
        }),
      /collides with a public room/
    );

    const gate = createAdmissionGate({
      privateRooms: [{ origin: ORIGIN, app: APP, room: ROOM, trustedIssuers: [alice.pubkey] }],
      publicRooms: new Set(['hub', 'greenhouse']),
      replayStore,
      now: () => clock
    });

    const token = createInviteToken({
      issuerSecretKey: alice.secretKey,
      recipientPubkey: bob.pubkey,
      origin: ORIGIN,
      app: APP,
      room: ROOM,
      ttlSec: 300,
      nowSec: clock
    });

    // 1. Forwarded invite: Mallory presents Bob's valid token with Mallory's signed proof -> rejected.
    const chMallory = gate.issueChallenge({ origin: ORIGIN, app: APP, room: ROOM });
    assert.equal(chMallory.ok, true);
    const malloryProof = createAdmissionProof({
      recipientSecretKey: mallory.secretKey,
      token,
      challenge: chMallory.challenge,
      nowSec: clock
    });
    const forwarded = await gate.verifyAndAdmit({
      origin: ORIGIN,
      app: APP,
      room: ROOM,
      token,
      proof: malloryProof
    });
    assert.equal(forwarded.ok, false);
    assert.equal(forwarded.code, 'recipient_mismatch');

    // 2. Concurrent race: two simultaneous legitimate redemptions of Bob's single-use token -> strictly 1 wins!
    const chA = gate.issueChallenge({ origin: ORIGIN, app: APP, room: ROOM });
    const chB = gate.issueChallenge({ origin: ORIGIN, app: APP, room: ROOM });
    const proofA = createAdmissionProof({
      recipientSecretKey: bob.secretKey,
      token,
      challenge: chA.challenge,
      nowSec: clock
    });
    const proofB = createAdmissionProof({
      recipientSecretKey: bob.secretKey,
      token,
      challenge: chB.challenge,
      nowSec: clock
    });
    const [resA, resB] = await Promise.all([
      gate.verifyAndAdmit({ origin: ORIGIN, app: APP, room: ROOM, token, proof: proofA }),
      gate.verifyAndAdmit({ origin: ORIGIN, app: APP, room: ROOM, token, proof: proofB })
    ]);
    const okCount = [resA, resB].filter((r) => r.ok).length;
    const replayCount = [resA, resB].filter((r) => !r.ok && r.code === 'invite_replayed').length;
    assert.equal(okCount, 1);
    assert.equal(replayCount, 1);

    // 3. Replaying the already-consumed challenge fails with challenge_replayed.
    const replayChallenge = await gate.verifyAndAdmit({
      origin: ORIGIN,
      app: APP,
      room: ROOM,
      token,
      proof: proofA
    });
    assert.equal(replayChallenge.ok, false);
    assert.equal(replayChallenge.code, 'challenge_replayed');

    // 4. Server restart durability: fresh replayStore + gate pointing at same directory still rejects replay!
    const restartedStore = await createFileReplayStore(replayDir);
    const restartedGate = createAdmissionGate({
      privateRooms: [{ origin: ORIGIN, app: APP, room: ROOM, trustedIssuers: [alice.pubkey] }],
      publicRooms: new Set(['hub', 'greenhouse']),
      replayStore: restartedStore,
      now: () => clock
    });
    const chAfterRestart = restartedGate.issueChallenge({ origin: ORIGIN, app: APP, room: ROOM });
    const proofAfterRestart = createAdmissionProof({
      recipientSecretKey: bob.secretKey,
      token,
      challenge: chAfterRestart.challenge,
      nowSec: clock
    });
    const replayedAfterRestart = await restartedGate.verifyAndAdmit({
      origin: ORIGIN,
      app: APP,
      room: ROOM,
      token,
      proof: proofAfterRestart
    });
    assert.equal(replayedAfterRestart.ok, false);
    assert.equal(replayedAfterRestart.code, 'invite_replayed');

    // 5. Untrusted issuer rejected.
    const badIssuerToken = createInviteToken({
      issuerSecretKey: untrusted.secretKey,
      recipientPubkey: bob.pubkey,
      origin: ORIGIN,
      app: APP,
      room: ROOM,
      ttlSec: 300,
      nowSec: clock
    });
    const chUntrusted = restartedGate.issueChallenge({ origin: ORIGIN, app: APP, room: ROOM });
    const proofUntrusted = createAdmissionProof({
      recipientSecretKey: bob.secretKey,
      token: badIssuerToken,
      challenge: chUntrusted.challenge,
      nowSec: clock
    });
    const untrustedRes = await restartedGate.verifyAndAdmit({
      origin: ORIGIN,
      app: APP,
      room: ROOM,
      token: badIssuerToken,
      proof: proofUntrusted
    });
    assert.equal(untrustedRes.ok, false);
    assert.equal(untrustedRes.code, 'untrusted_issuer');

    // 6. Expired token rejected.
    const shortToken = createInviteToken({
      issuerSecretKey: alice.secretKey,
      recipientPubkey: bob.pubkey,
      origin: ORIGIN,
      app: APP,
      room: ROOM,
      ttlSec: 20,
      nowSec: clock
    });
    clock += 25;
    const chExpired = restartedGate.issueChallenge({ origin: ORIGIN, app: APP, room: ROOM });
    const proofExpired = createAdmissionProof({
      recipientSecretKey: bob.secretKey,
      token: shortToken,
      challenge: chExpired.challenge,
      nowSec: clock
    });
    const expiredRes = await restartedGate.verifyAndAdmit({
      origin: ORIGIN,
      app: APP,
      room: ROOM,
      token: shortToken,
      proof: proofExpired
    });
    assert.equal(expiredRes.ok, false);
    assert.equal(expiredRes.code, 'invite_expired');

    // 7. Expired challenge rejected even with valid non-expired token.
    const validToken = createInviteToken({
      issuerSecretKey: alice.secretKey,
      recipientPubkey: bob.pubkey,
      origin: ORIGIN,
      app: APP,
      room: ROOM,
      ttlSec: 600,
      nowSec: clock
    });
    const chStale = restartedGate.issueChallenge({ origin: ORIGIN, app: APP, room: ROOM });
    const proofStale = createAdmissionProof({
      recipientSecretKey: bob.secretKey,
      token: validToken,
      challenge: chStale.challenge,
      nowSec: clock
    });
    clock += 120;
    const staleRes = await restartedGate.verifyAndAdmit({
      origin: ORIGIN,
      app: APP,
      room: ROOM,
      token: validToken,
      proof: proofStale
    });
    assert.equal(staleRes.ok, false);
    assert.equal(staleRes.code, 'challenge_expired');
  });
});

test('EasyRTC and Socket.IO middleware isolate private rooms without changing public rooms', async () => {
  await withTempDir(async (dir) => {
    const alice = generateKeypair();
    const bob = generateKeypair();
    let clock = 1765584000;
    const replayStore = await createFileReplayStore(join(dir, 'replay'));
    const gate = createAdmissionGate({
      privateRooms: [{ origin: ORIGIN, app: APP, room: ROOM, trustedIssuers: [alice.pubkey] }],
      publicRooms: new Set(['hub', 'greenhouse']),
      replayStore,
      now: () => clock
    });

    const publicCalls = [];
    let joins = 0;
    const hooks = createEasyRtcHooks(gate, {
      privateRoomJoin(conn, room, params, next) { joins++; next(null); },
      publicAuthenticate(socket, _id, app, _user, _cred, _msg, next) {
        publicCalls.push(`auth:${app}`);
        next(socket.handshake.headers.origin === 'https://arteeh.com' && app === 'hub' ? null : new Error('Wrong application'));
      },
      publicRoomJoin(conn, room, _params, next) {
        publicCalls.push(`join:${room}`);
        next(room === 'hub' ? null : new Error('Wrong room'));
      }
    });

    // Public hub room passes through untouched.
    const pubSocket = { handshake: { headers: { origin: 'https://arteeh.com' } }, data: {} };
    const pubAuthErr = await new Promise((resolve) =>
      hooks.authenticate(pubSocket, 'id1', 'hub', null, null, null, resolve)
    );
    assert.equal(pubAuthErr, null);
    const pubJoinErr = await new Promise((resolve) =>
      hooks.roomJoin({ socket: pubSocket, getAppName: () => 'hub' }, 'hub', {}, resolve)
    );
    assert.equal(pubJoinErr, null);
    assert.deepEqual(publicCalls, ['auth:hub', 'join:hub']);

    // Public socket cannot join private room.
    const crossJoinErr = await new Promise((resolve) =>
      hooks.roomJoin({ socket: pubSocket, getAppName: () => APP }, ROOM, {}, resolve)
    );
    assert.equal(crossJoinErr.message, 'private_admission_required');

    // Socket.IO middleware leaves public handshake alone and verifies private handshake.
    const sioMw = createSocketIoMiddleware(gate);
    const pubSioErr = await new Promise((resolve) =>
      sioMw({ handshake: { headers: { origin: 'https://arteeh.com' }, auth: {} }, data: {} }, resolve)
    );
    assert.equal(pubSioErr, undefined);

    const token = createInviteToken({
      issuerSecretKey: alice.secretKey,
      recipientPubkey: bob.pubkey,
      origin: ORIGIN,
      app: APP,
      room: ROOM,
      ttlSec: 120,
      nowSec: clock
    });
    const ch = gate.issueChallenge({ origin: ORIGIN, app: APP, room: ROOM }).challenge;
    const proof = createAdmissionProof({
      recipientSecretKey: bob.secretKey,
      token,
      challenge: ch,
      nowSec: clock
    });

    const privSocket = {
      handshake: {
        headers: { origin: ORIGIN },
        auth: { privateInvite: true, app: APP, room: ROOM, token, proof }
      },
      data: {}
    };
    const privSioErr = await new Promise((resolve) => sioMw(privSocket, resolve));
    assert.equal(privSioErr, undefined);
    assert.equal(privSocket.data.awPrivateAdmission.recipient, bob.pubkey);

    // Authenticated private socket passes EasyRTC authenticate + roomJoin for its exact room...
    const privAuthErr = await new Promise((resolve) =>
      hooks.authenticate(privSocket, 'id2', APP, null, null, null, resolve)
    );
    assert.equal(privAuthErr, null);
    const privJoinErr = await new Promise((resolve) =>
      hooks.roomJoin({ socket: privSocket, getAppName: () => APP }, ROOM, {}, resolve)
    );
    assert.equal(privJoinErr, null);
    assert.equal(joins, 1);

    // ...cannot hop into a different room...
    const hopErr = await new Promise((resolve) =>
      hooks.roomJoin({ socket: privSocket, getAppName: () => APP }, 'private:other', {}, resolve)
    );
    assert.equal(joins, 1);
    assert.equal(hopErr.message, 'private_admission_mismatch_or_expired');

    // ...and is rejected once the admission expires.
    clock += 180;
    const postExpiryJoinErr = await new Promise((resolve) =>
      hooks.roomJoin({ socket: privSocket, getAppName: () => APP }, ROOM, {}, resolve)
    );
    assert.equal(postExpiryJoinErr.message, 'private_admission_mismatch_or_expired');
  });
});

test('Explicit loopback mock Nostr relay delivers NIP-17 invite and relay outage preserves local visits and friends', async () => {
  await withTempDir(async (dir) => {
    assert.throws(() => validateExplicitRelays([]), /Relay choice must be explicit/);
    assert.throws(() => validateExplicitRelays(['ws://relay.example.test']), /must use wss/);

    const alice = generateKeypair();
    const bob = generateKeypair();
    const nowSec = Math.floor(Date.now() / 1000);

    const mockRelay = await startMockNostrRelay();
    try {
      const created = createNip17Invite({
        issuerSecretKey: alice.secretKey,
        recipientPubkey: bob.pubkey,
        origin: ORIGIN,
        app: APP,
        room: ROOM,
        note: 'Loopback relay test',
        relayHint: mockRelay.url,
        nowSec
      });

      const pubRes = await publishToRelays(created.giftWrap, [mockRelay.url], {
        allowLocalRelay: true,
        timeoutMs: 2000
      });
      assert.equal(pubRes.ok, true);
      assert.equal(pubRes.outage, false);
      assert.equal(mockRelay.stored.length, 1);
      // Relay only sees kind 1059 gift wrap ciphertext.
      assert.equal(mockRelay.stored[0].kind, 1059);
      assert.notEqual(mockRelay.stored[0].pubkey, alice.pubkey);
      assert.equal(mockRelay.stored[0].content.includes(ROOM), false);

      const fetched = await fetchInvitesFromRelays(bob.pubkey, [mockRelay.url], {
        allowLocalRelay: true,
        timeoutMs: 2000
      });
      assert.equal(fetched.ok, true);
      assert.equal(fetched.events.length, 1);
      const unwrapped = unwrapNip17Invite(fetched.events[0], bob.secretKey, {
        expectedIssuer: alice.pubkey,
        nowSec
      });
      assert.equal(unwrapped.ok, true);
      assert.equal(unwrapped.claims.inviteId, created.envelope.token.tags.find((t) => t[0] === 'd')[1]);
    } finally {
      await mockRelay.stop();
    }

    // Relay outage test: local friends and local site visits remain intact when relay is down.
    const store = await createLocalStore(join(dir, 'bob-state'));
    await store.addFriend({ pubkey: alice.pubkey, label: 'Alice' });
    await store.addSavedSite({ url: 'https://arteeh.com/', title: 'Hub' });

    const outageFetch = await fetchInvitesFromRelays(bob.pubkey, ['ws://127.0.0.1:1'], {
      allowLocalRelay: true,
      timeoutMs: 300
    });
    assert.equal(outageFetch.ok, false);
    assert.equal(outageFetch.outage, true);

    const visit = await store.canVisitLocally('https://arteeh.com/');
    assert.equal(visit.ok, true);
    assert.equal(visit.requiresRelay, false);
    assert.equal(visit.friendCount, 1);

    const snap = await store.getSnapshot();
    assert.equal(snap.friends.length, 1);
    assert.equal(snap.friends[0].pubkey, alice.pubkey);
  });
});

test('Isolated HTTP admission server leaves /health intact and handles full demo flow end-to-end', async () => {
  await withTempDir(async (dir) => {
    const res = await captureCli(['demo', '--work-dir', dir]);
    assert.equal(res.code, 0);
    assert.equal(res.out.includes('nsec1'), false);
    const report = JSON.parse(res.out);
    assert.equal(report.ok, true);
    assert.equal(report.nip17.giftWrapKind, 1059);
    assert.equal(report.nip17.bobUnwrapOk, true);
    assert.equal(report.nip17.malloryUnwrapRejected, 'unwrap_failed');
    assert.equal(report.relayOutage.simulatedOutageDetected, true);
    assert.equal(report.relayOutage.localVisitAllowed, true);
    assert.equal(report.relayOutage.friendsPreserved, 1);
    assert.equal(report.admission.forwardedInviteStatus, 403);
    assert.equal(report.admission.forwardedInviteCode, 'recipient_mismatch');
    assert.equal(report.admission.recipientAdmittedStatus, 200);
    assert.equal(report.admission.recipientAdmittedOk, true);
    assert.equal(report.admission.replayStatus, 403);
    assert.equal(report.admission.replayCode, 'invite_replayed');
    assert.equal(report.admission.expiredStatus, 403);
    assert.equal(report.admission.expiredCode, 'invite_expired');

    // Also confirm /health on standalone server works alongside private routes.
    const alice = generateKeypair();
    const replayStore = await createFileReplayStore(join(dir, 'health-replay'));
    const gate = createAdmissionGate({
      privateRooms: [{ origin: ORIGIN, app: APP, room: ROOM, trustedIssuers: [alice.pubkey] }],
      replayStore
    });
    const srv = createPrivateAdmissionServer({ gate, host: '127.0.0.1', port: 0 });
    const { baseUrl } = await srv.start();
    try {
      const healthRes = await fetch(`${baseUrl}/health`);
      assert.equal(healthRes.status, 200);
      assert.equal((await healthRes.text()).trim(), 'ok');
    } finally {
      await srv.stop();
    }
  });
});

test('Replay store prune removes expired records while retaining active ones, and CLI subprocess demo works cleanly', async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFileAsync = promisify(execFile);

  await withTempDir(async (dir) => {
    const store = await createFileReplayStore(join(dir, 'prune-store'));
    const t0 = 1765584000;
    assert.equal((await store.consumeInvite('a'.repeat(32), t0 + 10, t0)).ok, true);
    assert.equal((await store.consumeInvite('b'.repeat(32), t0 + 500, t0)).ok, true);

    const pruned = await store.prune(t0 + 100, 60);
    assert.equal(pruned.invites, 1);
    assert.equal(await store.hasInvite('a'.repeat(32)), false);
    assert.equal(await store.hasInvite('b'.repeat(32)), true);

    const demoDir = join(dir, 'cli-subproc-demo');
    const { stdout, stderr } = await execFileAsync(process.execPath, ['cli.mjs', 'demo', '--work-dir', demoDir], {cwd: import.meta.dirname});
    assert.equal(stderr, '');
    assert.equal(stdout.includes('nsec1'), false);
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.admission.forwardedInviteCode, 'recipient_mismatch');
    assert.equal(parsed.admission.replayCode, 'invite_replayed');
    assert.equal(parsed.admission.expiredCode, 'invite_expired');

    // End-to-end file CLI flow: keygen -> create -> unwrap -> prove.
    const flowDir = join(dir, 'cli-flow');
    const aliceKey = join(flowDir, 'alice.key');
    const bobKey = join(flowDir, 'bob.key');
    const wrapFile = join(flowDir, 'wrap.json');
    const tokenFile = join(flowDir, 'token.json');
    const challengeFile = join(flowDir, 'challenge.json');
    const proofFile = join(flowDir, 'proof.json');
    const { mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(flowDir, { recursive: true, mode: 0o700 });

    const aliceOut = JSON.parse((await captureCli(['keygen', '--out-key-file', aliceKey])).out);
    const bobOut = JSON.parse((await captureCli(['keygen', '--out-key-file', bobKey])).out);
    const createRes = await captureCli([
      'create',
      '--key-file', aliceKey,
      '--recipient', bobOut.npub,
      '--origin', ORIGIN,
      '--app', APP,
      '--room', ROOM,
      '--ttl', '300',
      '--note', 'CLI file pipeline',
      '--out', wrapFile
    ]);
    assert.equal(createRes.code, 0);
    const unwrapRes = await captureCli([
      'unwrap',
      '--key-file', bobKey,
      '--in', wrapFile,
      '--expected-issuer', aliceOut.npub,
      '--out-token', tokenFile
    ]);
    assert.equal(unwrapRes.code, 0);
    assert.equal(JSON.parse(unwrapRes.out).claims.room, ROOM);

    const gate = createAdmissionGate({
      privateRooms: [{ origin: ORIGIN, app: APP, room: ROOM, trustedIssuers: [aliceOut.pubkey] }],
      replayStore: store
    });
    const ch = gate.issueChallenge({ origin: ORIGIN, app: APP, room: ROOM });
    await writeFile(challengeFile, JSON.stringify(ch, null, 2));
    const proveRes = await captureCli([
      'prove',
      '--key-file', bobKey,
      '--token-file', tokenFile,
      '--challenge-file', challengeFile,
      '--out', proofFile
    ]);
    assert.equal(proveRes.code, 0);
    const { readFile } = await import('node:fs/promises');
    const token = JSON.parse(await readFile(tokenFile, 'utf8'));
    const proof = JSON.parse(await readFile(proofFile, 'utf8'));
    const admitted = await gate.verifyAndAdmit({ origin: ORIGIN, app: APP, room: ROOM, token, proof });
    assert.equal(admitted.ok, true);
    assert.equal(admitted.admission.recipient, bobOut.pubkey);
  });
});
