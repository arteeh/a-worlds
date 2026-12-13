import { randomBytes } from 'node:crypto';
import {
  DEFAULT_CLOCK_SKEW_SEC,
  MAX_TTL_SEC,
  normalizeOrigin,
  validateAppAndRoom,
  verifyAdmissionProof,
  verifyInviteToken
} from './invite.mjs';
import { normalizePubkey } from './keys.mjs';

const DEFAULT_CHALLENGE_TTL_SEC = 60;
const MAX_CHALLENGE_TTL_SEC = 300;
const MAX_PENDING_CHALLENGES = 4096;

function roomKey(app, room) {
  return `${app}\n${room}`;
}

export function createAdmissionGate({
  privateRooms = [],
  publicRooms = new Set(),
  replayStore,
  challengeTtlSec = DEFAULT_CHALLENGE_TTL_SEC,
  clockSkewSec = DEFAULT_CLOCK_SKEW_SEC,
  maxTokenTtlSec = MAX_TTL_SEC,
  allowInsecureOrigin = false,
  now = () => Math.floor(Date.now() / 1000)
} = {}) {
  if (!replayStore || typeof replayStore.consumeInvite !== 'function' || typeof replayStore.consumeChallenge !== 'function') {
    throw new Error('A durable atomic replayStore is required.');
  }
  if (!Number.isInteger(challengeTtlSec) || challengeTtlSec < 5 || challengeTtlSec > MAX_CHALLENGE_TTL_SEC) {
    throw new Error(`challengeTtlSec must be an integer between 5 and ${MAX_CHALLENGE_TTL_SEC}.`);
  }

  const normalizedPublic = new Set();
  for (const entry of publicRooms) {
    if (typeof entry === 'string') {
      normalizedPublic.add(entry);
    } else if (entry && typeof entry === 'object' && entry.app && entry.room) {
      normalizedPublic.add(roomKey(entry.app, entry.room));
    }
  }

  const policies = new Map();
  const privateApps = new Set();

  for (const cfg of privateRooms) {
    if (!cfg || typeof cfg !== 'object') {
      throw new Error('Each private room policy must be an object.');
    }
    const origin = normalizeOrigin(cfg.origin, { allowInsecureOrigin });
    validateAppAndRoom(cfg.app, cfg.room);
    const key = roomKey(cfg.app, cfg.room);
    if (normalizedPublic.has(cfg.room) || normalizedPublic.has(key)) {
      throw new Error(`Private room ${cfg.app}/${cfg.room} collides with a public room.`);
    }
    const issuers = new Set();
    for (const pk of cfg.trustedIssuers || []) {
      issuers.add(normalizePubkey(pk));
    }
    if (issuers.size === 0) {
      throw new Error(`Private room ${cfg.app}/${cfg.room} must configure at least one trustedIssuer.`);
    }
    policies.set(key, {
      origin,
      app: cfg.app,
      room: cfg.room,
      trustedIssuers: issuers,
      requiredScope: cfg.requiredScope || 'room:join',
      maxTokenTtlSec: cfg.maxTokenTtlSec ?? maxTokenTtlSec
    });
    privateApps.add(cfg.app);
  }

  const pendingChallenges = new Map();

  function sweepExpiredChallenges(nowSec) {
    for (const [id, ch] of pendingChallenges.entries()) {
      if (nowSec >= ch.expiresAt) {
        pendingChallenges.delete(id);
      }
    }
  }

  function getPolicy(app, room) {
    return policies.get(roomKey(app, room)) || null;
  }

  function isPrivateRoom(app, room) {
    return policies.has(roomKey(app, room));
  }

  function isPrivateApp(app) {
    return privateApps.has(app);
  }

  function isAllowedOrigin(origin) {
    for (const p of policies.values()) {
      if (p.origin === origin) return true;
    }
    return false;
  }

  function issueChallenge({ origin, app, room }) {
    const policy = getPolicy(app, room);
    if (!policy) {
      return { ok: false, code: 'unknown_private_room', message: 'Not a configured private room.' };
    }
    let normalizedOrigin;
    try {
      normalizedOrigin = normalizeOrigin(origin, { allowInsecureOrigin });
    } catch {
      return { ok: false, code: 'invalid_origin', message: 'Invalid origin.' };
    }
    if (normalizedOrigin !== policy.origin) {
      return { ok: false, code: 'origin_mismatch', message: 'Origin is not permitted for this private room.' };
    }
    const nowSec = now();
    sweepExpiredChallenges(nowSec);
    if (pendingChallenges.size >= MAX_PENDING_CHALLENGES) {
      return { ok: false, code: 'challenge_capacity', message: 'Too many pending challenges; retry shortly.' };
    }
    const challengeId = randomBytes(16).toString('hex');
    const nonce = randomBytes(32).toString('hex');
    const challenge = {
      challengeId,
      nonce,
      origin: policy.origin,
      app: policy.app,
      room: policy.room,
      issuedAt: nowSec,
      expiresAt: nowSec + challengeTtlSec
    };
    pendingChallenges.set(challengeId, challenge);
    return { ok: true, challenge: { ...challenge } };
  }

  async function verifyAndAdmit({ token, proof, origin, app, room }) {
    const policy = getPolicy(app, room);
    if (!policy) {
      return { ok: false, code: 'unknown_private_room', message: 'Not a configured private room.' };
    }
    let normalizedOrigin;
    try {
      normalizedOrigin = normalizeOrigin(origin, { allowInsecureOrigin });
    } catch {
      return { ok: false, code: 'invalid_origin', message: 'Invalid origin.' };
    }
    if (normalizedOrigin !== policy.origin) {
      return { ok: false, code: 'origin_mismatch', message: 'Request origin does not match private room policy.' };
    }

    const nowSec = now();
    const tokenResult = verifyInviteToken(token, {
      nowSec,
      clockSkewSec,
      maxTtlSec: policy.maxTokenTtlSec,
      allowInsecureOrigin
    });
    if (!tokenResult.ok) {
      return tokenResult;
    }

    const claims = tokenResult.claims;
    if (!policy.trustedIssuers.has(claims.issuer)) {
      return { ok: false, code: 'untrusted_issuer', message: 'Invite token issuer is not trusted for this room.' };
    }
    if (claims.origin !== policy.origin) {
      return { ok: false, code: 'origin_mismatch', message: 'Invite token origin does not match room origin.' };
    }
    if (claims.app !== policy.app) {
      return { ok: false, code: 'app_mismatch', message: 'Invite token app does not match target app.' };
    }
    if (claims.room !== policy.room) {
      return { ok: false, code: 'room_mismatch', message: 'Invite token room does not match target room.' };
    }
    if (!claims.scope.includes(policy.requiredScope)) {
      return { ok: false, code: 'insufficient_scope', message: 'Invite token does not include required room scope.' };
    }

    let proofChallengeId;
    try {
      const parsedProof = typeof proof?.content === 'string' ? JSON.parse(proof.content) : null;
      proofChallengeId = parsedProof?.challengeId;
    } catch {
      proofChallengeId = null;
    }
    if (typeof proofChallengeId !== 'string' || !proofChallengeId) {
      return { ok: false, code: 'missing_challenge', message: 'Admission proof is missing a valid challengeId.' };
    }

    const challenge = pendingChallenges.get(proofChallengeId);
    if (!challenge) {
      const alreadyConsumed = await replayStore.hasChallenge(proofChallengeId);
      if (alreadyConsumed) {
        return { ok: false, code: 'challenge_replayed', message: 'Server challenge has already been used.' };
      }
      return { ok: false, code: 'unknown_challenge', message: 'Unknown or expired server challenge.' };
    }
    if (nowSec >= challenge.expiresAt) {
      pendingChallenges.delete(proofChallengeId);
      return { ok: false, code: 'challenge_expired', message: 'Server challenge has expired.' };
    }
    if (
      challenge.origin !== policy.origin ||
      challenge.app !== policy.app ||
      challenge.room !== policy.room
    ) {
      return { ok: false, code: 'challenge_binding_mismatch', message: 'Challenge does not match target room.' };
    }

    // Verify recipient proof BEFORE consuming the single-use invite token so a
    // third party holding a forwarded token cannot burn the true recipient's invite.
    const proofResult = verifyAdmissionProof(proof, {
      expectedRecipient: claims.recipient,
      challenge,
      inviteId: claims.inviteId,
      tokenId: claims.tokenId,
      clockSkewSec
    });
    if (!proofResult.ok) {
      return proofResult;
    }

    // Atomically consume the challenge first so concurrent retries with the same
    // challenge cannot race past verification.
    pendingChallenges.delete(challenge.challengeId);
    const chConsume = await replayStore.consumeChallenge(challenge.challengeId, challenge.expiresAt, nowSec);
    if (!chConsume.ok) {
      return { ok: false, code: 'challenge_replayed', message: 'Server challenge has already been consumed.' };
    }

    if (claims.singleUse) {
      const invConsume = await replayStore.consumeInvite(claims.inviteId, claims.expiresAt, nowSec);
      if (!invConsume.ok) {
        return { ok: false, code: 'invite_replayed', message: 'Invite token has already been used.' };
      }
    }

    return {
      ok: true,
      admission: Object.freeze({
        inviteId: claims.inviteId,
        issuer: claims.issuer,
        recipient: claims.recipient,
        origin: claims.origin,
        app: claims.app,
        room: claims.room,
        scope: Object.freeze([...claims.scope]),
        admittedAt: nowSec,
        expiresAt: claims.expiresAt
      })
    };
  }

  function isAdmissionActive(admission, { origin, app, room }) {
    if (!admission || typeof admission !== 'object') return false;
    const nowSec = now();
    return (
      admission.origin === origin &&
      admission.app === app &&
      admission.room === room &&
      typeof admission.expiresAt === 'number' &&
      nowSec < admission.expiresAt
    );
  }

  return {
    getPolicy,
    isPrivateRoom,
    isPrivateApp,
    isAllowedOrigin,
    issueChallenge,
    verifyAndAdmit,
    isAdmissionActive,
    now
  };
}
