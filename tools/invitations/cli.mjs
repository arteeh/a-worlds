#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  assertExplicitPath,
  assertNoSecretInArgv,
  formatNpub,
  generateKeypair,
  loadSecretKeyFromFile,
  loadSecretKeyFromStream,
  redactSecrets,
  saveSecretKeyToFile
} from './lib/keys.mjs';
import {
  DEFAULT_TTL_SEC,
  createAdmissionProof,
  createNip17Invite,
  unwrapNip17Invite
} from './lib/invite.mjs';
import { createFileReplayStore } from './lib/replay-store.mjs';
import { createAdmissionGate } from './lib/admission.mjs';
import { createPrivateAdmissionServer } from './lib/middleware.mjs';
import { publishToRelays, fetchInvitesFromRelays } from './lib/relay.mjs';
import { createLocalStore } from './lib/local-store.mjs';
import { getPublicKey } from 'nostr-tools/pure';

function parseArgs(argv) {
  assertNoSecretInArgv(argv);
  const [command, ...rest] = argv;
  const opts = { relays: [] };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (!arg.startsWith('--')) {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }
    const eq = arg.indexOf('=');
    const key = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
    const hasInline = eq >= 0;
    const isFlag = new Set([
      'force',
      'key-stdin',
      'allow-local-relay',
      'allow-insecure-origin',
      'help'
    ]).has(key);

    if (isFlag && !hasInline) {
      opts[key] = true;
      continue;
    }
    const value = hasInline ? arg.slice(eq + 1) : rest[++i];
    if (value === undefined) {
      throw new Error(`Missing value for --${key}`);
    }
    if (key === 'relay') {
      opts.relays.push(value);
    } else {
      opts[key] = value;
    }
  }
  return { command, opts };
}

async function readSecretKey(opts, stdin = process.stdin) {
  if (opts['key-file'] && opts['key-stdin']) {
    throw new Error('Specify either --key-file or --key-stdin, not both.');
  }
  if (opts['key-file']) {
    return loadSecretKeyFromFile(opts['key-file']);
  }
  if (opts['key-stdin']) {
    return loadSecretKeyFromStream(stdin);
  }
  throw new Error('Missing key input; pass --key-file <path> or --key-stdin (never put keys in CLI arguments).');
}

function usage() {
  return [
    'A-Worlds opt-in NIP-17 private invitations prototype CLI',
    '',
    'Commands:',
    '  keygen --out-key-file <path> [--force]',
    '  pubkey --key-file <path> | --key-stdin',
    '  create --key-file <path>|--key-stdin --recipient <npub|hex> --origin <https://...> --app <app> --room <room>',
    '         [--ttl <sec>] [--note <text>] [--room-url <url>] [--out <file>] [--relay <wss://...>]',
    '  unwrap --key-file <path>|--key-stdin --in <file> [--expected-issuer <npub|hex>] [--out-token <file>]',
    '  fetch  --key-file <path>|--key-stdin --relay <wss://...> [--expected-issuer <npub|hex>]',
    '  prove  --key-file <path>|--key-stdin --token-file <file> --challenge-file <file> [--out <file>]',
    '  demo   --work-dir <dir>',
    '',
    'Security rules:',
    '  - Never pass secret keys on the command line; use --key-file (0600) or --key-stdin.',
    '  - Relay selection is always explicit (--relay); no default public relays are contacted.',
    '  - No automatic access to $HOME.'
  ].join('\n');
}

async function runDemo(workDir) {
  const root = assertExplicitPath(workDir, '--work-dir');
  const keysDir = join(root, 'keys');
  const replayDir = join(root, 'replay-store');
  const localDir = join(root, 'bob-local-state');
  await mkdir(keysDir, { recursive: true, mode: 0o700 });

  const alice = generateKeypair();
  const bob = generateKeypair();
  const mallory = generateKeypair();
  await saveSecretKeyToFile(join(keysDir, 'alice.key'), alice.secretKey, { force: true });
  await saveSecretKeyToFile(join(keysDir, 'bob.key'), bob.secretKey, { force: true });
  await saveSecretKeyToFile(join(keysDir, 'mallory.key'), mallory.secretKey, { force: true });

  const origin = 'https://private.example.test';
  const app = 'private-hub';
  const room = 'private:studio-1';
  let currentTime = Math.floor(Date.now() / 1000);

  const bobStore = await createLocalStore(localDir);
  await bobStore.addFriend({ pubkey: alice.pubkey, label: 'Alice' });
  await bobStore.addSavedSite({ url: `${origin}/`, title: 'Private Studio' });

  // Simulate a relay outage against an unroutable local port; verify friends and local visits survive.
  const invite = createNip17Invite({
    issuerSecretKey: alice.secretKey,
    recipientPubkey: bob.pubkey,
    origin,
    app,
    room,
    ttlSec: 300,
    note: 'Come check out the private studio',
    nowSec: currentTime
  });
  const outageResult = await publishToRelays(invite.giftWrap, ['ws://127.0.0.1:1'], {
    allowLocalRelay: true,
    timeoutMs: 300
  });
  const localVisitDuringOutage = await bobStore.canVisitLocally(`${origin}/`);
  const bobSnapshot = await bobStore.getSnapshot();

  // Save wrapped invite locally to simulate delivery without external relays.
  const wrapPath = join(root, 'invite-giftwrap.json');
  await writeFile(wrapPath, JSON.stringify(invite.giftWrap, null, 2) + '\n', { mode: 0o600 });

  const malloryUnwrap = unwrapNip17Invite(invite.giftWrap, mallory.secretKey, { nowSec: currentTime });
  const bobUnwrap = unwrapNip17Invite(invite.giftWrap, bob.secretKey, {
    expectedIssuer: alice.pubkey,
    nowSec: currentTime
  });
  if (!bobUnwrap.ok) {
    throw new Error(`Unexpected unwrap failure: ${bobUnwrap.code}`);
  }

  const replayStore = await createFileReplayStore(replayDir);
  const gate = createAdmissionGate({
    privateRooms: [{ origin, app, room, trustedIssuers: [alice.pubkey] }],
    publicRooms: new Set(['hub', 'greenhouse']),
    replayStore,
    now: () => currentTime
  });
  const srv = createPrivateAdmissionServer({ gate, host: '127.0.0.1', port: 0 });
  const { baseUrl } = await srv.start();

  async function requestChallenge() {
    const res = await fetch(`${baseUrl}/private/challenge`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ app, room })
    });
    return { status: res.status, body: await res.json() };
  }

  async function submitAdmission(token, proof) {
    const res = await fetch(`${baseUrl}/private/admit`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ app, room, token, proof })
    });
    return { status: res.status, body: await res.json() };
  }

  try {
    // 1. Forwarded invite test: Mallory tries to use Bob's unwrapped token with Mallory's proof.
    const chMallory = await requestChallenge();
    const malloryProof = createAdmissionProof({
      recipientSecretKey: mallory.secretKey,
      token: bobUnwrap.envelope.token,
      challenge: chMallory.body.challenge,
      nowSec: currentTime
    });
    const forwardedRes = await submitAdmission(bobUnwrap.envelope.token, malloryProof);

    // 2. Legitimate recipient (Bob) proves possession of recipient pubkey and is admitted.
    const chBob1 = await requestChallenge();
    const bobProof1 = createAdmissionProof({
      recipientSecretKey: bob.secretKey,
      token: bobUnwrap.envelope.token,
      challenge: chBob1.body.challenge,
      nowSec: currentTime
    });
    const bobAdmitRes = await submitAdmission(bobUnwrap.envelope.token, bobProof1);

    // 3. Replay test: Bob tries to reuse the same single-use invite with a brand-new challenge.
    const chBob2 = await requestChallenge();
    const bobProof2 = createAdmissionProof({
      recipientSecretKey: bob.secretKey,
      token: bobUnwrap.envelope.token,
      challenge: chBob2.body.challenge,
      nowSec: currentTime
    });
    const replayRes = await submitAdmission(bobUnwrap.envelope.token, bobProof2);

    // 4. Expiry test: Fresh invite, then advance clock past expiresAt.
    const shortInvite = createNip17Invite({
      issuerSecretKey: alice.secretKey,
      recipientPubkey: bob.pubkey,
      origin,
      app,
      room,
      ttlSec: 30,
      nowSec: currentTime
    });
    currentTime += 60;
    const chExpired = await requestChallenge();
    const expiredProof = createAdmissionProof({
      recipientSecretKey: bob.secretKey,
      token: shortInvite.token,
      challenge: chExpired.body.challenge,
      nowSec: currentTime
    });
    const expiredRes = await submitAdmission(shortInvite.token, expiredProof);

    return {
      ok: true,
      mode: 'local-offline-simulation',
      identities: {
        aliceNpub: alice.npub,
        bobNpub: bob.npub,
        malloryNpub: mallory.npub
      },
      nip17: {
        giftWrapKind: invite.giftWrap.kind,
        giftWrapFile: wrapPath,
        bobUnwrapOk: bobUnwrap.ok,
        malloryUnwrapRejected: !malloryUnwrap.ok ? malloryUnwrap.code : false
      },
      relayOutage: {
        simulatedOutageDetected: outageResult.outage,
        localVisitAllowed: localVisitDuringOutage.ok && !localVisitDuringOutage.requiresRelay,
        friendsPreserved: bobSnapshot.friends.length
      },
      admission: {
        forwardedInviteStatus: forwardedRes.status,
        forwardedInviteCode: forwardedRes.body.code,
        recipientAdmittedStatus: bobAdmitRes.status,
        recipientAdmittedOk: bobAdmitRes.body.ok,
        replayStatus: replayRes.status,
        replayCode: replayRes.body.code,
        expiredStatus: expiredRes.status,
        expiredCode: expiredRes.body.code
      }
    };
  } finally {
    await srv.stop();
  }
}

export async function runCli(argv, { stdin = process.stdin, stdout = process.stdout } = {}) {
  const { command, opts } = parseArgs(argv);
  if (!command || command === 'help' || opts.help) {
    stdout.write(usage() + '\n');
    return 0;
  }

  if (command === 'keygen') {
    const outFile = assertExplicitPath(opts['out-key-file'], '--out-key-file');
    const kp = generateKeypair();
    const saved = await saveSecretKeyToFile(outFile, kp.secretKey, { force: Boolean(opts.force) });
    stdout.write(JSON.stringify(saved, null, 2) + '\n');
    return 0;
  }

  if (command === 'pubkey') {
    const sk = await readSecretKey(opts, stdin);
    const pubkey = getPublicKey(sk);
    stdout.write(JSON.stringify({ pubkey, npub: formatNpub(pubkey) }, null, 2) + '\n');
    return 0;
  }

  if (command === 'create') {
    const sk = await readSecretKey(opts, stdin);
    const ttlSec = opts.ttl !== undefined ? Number(opts.ttl) : DEFAULT_TTL_SEC;
    if (!Number.isInteger(ttlSec)) {
      throw new Error('--ttl must be an integer number of seconds.');
    }
    const created = createNip17Invite({
      issuerSecretKey: sk,
      recipientPubkey: opts.recipient,
      origin: opts.origin,
      app: opts.app,
      room: opts.room,
      ttlSec,
      note: opts.note || '',
      roomUrl: opts['room-url'] || '',
      relayHint: opts.relays[0] || '',
      allowInsecureOrigin: Boolean(opts['allow-insecure-origin'])
    });
    if (opts.out) {
      const outPath = assertExplicitPath(opts.out, '--out');
      await writeFile(outPath, JSON.stringify(created.giftWrap, null, 2) + '\n', { mode: 0o600 });
    }
    let relayResult = null;
    if (opts.relays.length > 0) {
      relayResult = await publishToRelays(created.giftWrap, opts.relays, {
        allowLocalRelay: Boolean(opts['allow-local-relay'])
      });
    }
    stdout.write(
      JSON.stringify(
        {
          ok: true,
          issuer: created.issuer,
          recipient: created.recipient,
          giftWrapId: created.giftWrap.id,
          giftWrapKind: created.giftWrap.kind,
          outFile: opts.out || null,
          relayResult
        },
        null,
        2
      ) + '\n'
    );
    return 0;
  }

  if (command === 'unwrap') {
    const sk = await readSecretKey(opts, stdin);
    const inPath = assertExplicitPath(opts.in, '--in');
    const giftWrap = JSON.parse(await readFile(inPath, 'utf8'));
    const res = unwrapNip17Invite(giftWrap, sk, {
      expectedIssuer: opts['expected-issuer'],
      allowInsecureOrigin: Boolean(opts['allow-insecure-origin'])
    });
    if (!res.ok) {
      stdout.write(JSON.stringify(res, null, 2) + '\n');
      return 1;
    }
    if (opts['out-token']) {
      const outToken = assertExplicitPath(opts['out-token'], '--out-token');
      await writeFile(outToken, JSON.stringify(res.envelope.token, null, 2) + '\n', { mode: 0o600 });
    }
    stdout.write(
      JSON.stringify(
        {
          ok: true,
          note: res.envelope.note,
          roomUrl: res.envelope.roomUrl,
          claims: res.claims,
          tokenFile: opts['out-token'] || null
        },
        null,
        2
      ) + '\n'
    );
    return 0;
  }

  if (command === 'fetch') {
    const sk = await readSecretKey(opts, stdin);
    const recipient = getPublicKey(sk);
    const fetched = await fetchInvitesFromRelays(recipient, opts.relays, {
      allowLocalRelay: Boolean(opts['allow-local-relay'])
    });
    const invites = [];
    for (const evt of fetched.events) {
      const unwrapped = unwrapNip17Invite(evt, sk, {
        expectedIssuer: opts['expected-issuer'],
        allowInsecureOrigin: Boolean(opts['allow-insecure-origin'])
      });
      if (unwrapped.ok) {
        invites.push({
          giftWrapId: evt.id,
          note: unwrapped.envelope.note,
          roomUrl: unwrapped.envelope.roomUrl,
          claims: unwrapped.claims
        });
      }
    }
    stdout.write(
      JSON.stringify(
        {
          ok: fetched.ok,
          outage: fetched.outage,
          reachable: fetched.reachable,
          failed: fetched.failed,
          invites
        },
        null,
        2
      ) + '\n'
    );
    return 0;
  }

  if (command === 'prove') {
    const sk = await readSecretKey(opts, stdin);
    const tokenPath = assertExplicitPath(opts['token-file'], '--token-file');
    const challengePath = assertExplicitPath(opts['challenge-file'], '--challenge-file');
    const token = JSON.parse(await readFile(tokenPath, 'utf8'));
    const challengeData = JSON.parse(await readFile(challengePath, 'utf8'));
    const challenge = challengeData.challenge || challengeData;
    const proof = createAdmissionProof({ recipientSecretKey: sk, token, challenge });
    if (opts.out) {
      const outPath = assertExplicitPath(opts.out, '--out');
      await writeFile(outPath, JSON.stringify(proof, null, 2) + '\n', { mode: 0o600 });
      stdout.write(JSON.stringify({ ok: true, proofId: proof.id, outFile: outPath }, null, 2) + '\n');
    } else {
      stdout.write(JSON.stringify(proof, null, 2) + '\n');
    }
    return 0;
  }

  if (command === 'demo') {
    const report = await runDemo(opts['work-dir']);
    stdout.write(JSON.stringify(report, null, 2) + '\n');
    return 0;
  }

  throw new Error(`Unknown command: ${command}`);
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(redactSecrets(err?.message || String(err)) + '\n');
      process.exitCode = 1;
    });
}
