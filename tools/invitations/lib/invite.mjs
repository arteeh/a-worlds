import { randomBytes } from 'node:crypto';
import { finalizeEvent, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import * as nip17 from 'nostr-tools/nip17';
import { isHexPubkey, normalizePubkey } from './keys.mjs';

export const INVITE_ENVELOPE_SCHEMA = 'a-worlds.invite.v1';
export const INVITE_TOKEN_KIND = 29810;
export const INVITE_TOKEN_DOMAIN = 'a-worlds:invite-token:v1';
export const ADMISSION_PROOF_KIND = 29811;
export const ADMISSION_PROOF_DOMAIN = 'a-worlds:admission-proof:v1';

export const DEFAULT_TTL_SEC = 900;
export const MAX_TTL_SEC = 86400;
export const DEFAULT_CLOCK_SKEW_SEC = 30;
export const MAX_NOTE_LEN = 240;

const APP_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const ROOM_NAME_RE = /^[a-z0-9][a-z0-9:_-]{0,63}$/;
const INVITE_ID_RE = /^[0-9a-f]{32,64}$/;
const SCOPE_ITEM_RE = /^[a-z][a-z0-9:_-]{0,31}$/;
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const FORBIDDEN_ENVELOPE_KEYS = new Set([
  'pose',
  'position',
  'rotation',
  'movement',
  'voice',
  'audio',
  'history',
  'visits',
  'visitHistory'
]);

function cloneCleanEvent(evt) {
  if (!evt || typeof evt !== 'object' || Array.isArray(evt)) return null;
  return {
    id: evt.id,
    pubkey: evt.pubkey,
    created_at: evt.created_at,
    kind: evt.kind,
    tags: Array.isArray(evt.tags) ? evt.tags.map((t) => (Array.isArray(t) ? [...t] : t)) : evt.tags,
    content: evt.content,
    sig: evt.sig
  };
}

function getTagValue(tags, name) {
  if (!Array.isArray(tags)) return undefined;
  const match = tags.find((t) => Array.isArray(t) && t[0] === name && typeof t[1] === 'string');
  return match ? match[1] : undefined;
}

export function normalizeOrigin(input, { allowInsecureOrigin = false } = {}) {
  if (typeof input !== 'string' || !input.trim()) {
    throw new Error('Origin must be a non-empty URL string.');
  }
  let url;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error('Invalid origin URL.');
  }
  if (url.username || url.password) {
    throw new Error('Origin URL must not include credentials.');
  }
  if (url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Origin must not include a path, query, or fragment.');
  }
  if (url.protocol === 'https:') {
    return url.origin;
  }
  if (allowInsecureOrigin && url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)) {
    return url.origin;
  }
  throw new Error('Origin must use https:// (or explicit local http:// with allowInsecureOrigin).');
}

export function validateRoomUrl(roomUrl, expectedOrigin, { allowInsecureOrigin = false } = {}) {
  if (typeof roomUrl !== 'string' || !roomUrl.trim()) {
    throw new Error('Room URL must be a non-empty URL string.');
  }
  let url;
  try {
    url = new URL(roomUrl.trim());
  } catch {
    throw new Error('Invalid room URL.');
  }
  if (url.username || url.password) {
    throw new Error('Room URL must not include credentials.');
  }
  const normalizedOrigin = normalizeOrigin(url.origin, { allowInsecureOrigin });
  if (normalizedOrigin !== expectedOrigin) {
    throw new Error('Room URL origin does not match invite origin.');
  }
  return url.toString();
}

export function validateAppAndRoom(app, room) {
  if (typeof app !== 'string' || !APP_NAME_RE.test(app)) {
    throw new Error('Invalid app identifier.');
  }
  if (typeof room !== 'string' || !ROOM_NAME_RE.test(room)) {
    throw new Error('Invalid room identifier.');
  }
}

export function validateScope(scope) {
  if (!Array.isArray(scope) || scope.length === 0 || scope.length > 8) {
    throw new Error('Scope must be a non-empty array of 1..8 entries.');
  }
  const unique = [];
  for (const item of scope) {
    if (typeof item !== 'string' || !SCOPE_ITEM_RE.test(item)) {
      throw new Error('Invalid scope item.');
    }
    if (!unique.includes(item)) unique.push(item);
  }
  return unique;
}

export function createInviteToken({
  issuerSecretKey,
  recipientPubkey,
  origin,
  app,
  room,
  scope = ['room:join'],
  ttlSec = DEFAULT_TTL_SEC,
  singleUse = true,
  inviteId,
  nowSec = Math.floor(Date.now() / 1000),
  allowInsecureOrigin = false
}) {
  if (!(issuerSecretKey instanceof Uint8Array) || issuerSecretKey.length !== 32) {
    throw new Error('issuerSecretKey must be a 32-byte Uint8Array.');
  }
  const recipient = normalizePubkey(recipientPubkey);
  const normalizedOrigin = normalizeOrigin(origin, { allowInsecureOrigin });
  validateAppAndRoom(app, room);
  const cleanScope = validateScope(scope);
  if (!Number.isInteger(ttlSec) || ttlSec < 1 || ttlSec > MAX_TTL_SEC) {
    throw new Error(`ttlSec must be an integer between 1 and ${MAX_TTL_SEC}.`);
  }
  if (!Number.isInteger(nowSec) || nowSec < 1) {
    throw new Error('nowSec must be a positive integer.');
  }
  if (typeof singleUse !== 'boolean') {
    throw new Error('singleUse must be a boolean.');
  }
  const id = inviteId ?? randomBytes(16).toString('hex');
  if (typeof id !== 'string' || !INVITE_ID_RE.test(id)) {
    throw new Error('inviteId must be 32..64 lowercase hex characters.');
  }
  const issuedAt = nowSec;
  const expiresAt = issuedAt + ttlSec;
  const payload = {
    v: 1,
    inviteId: id,
    recipient,
    origin: normalizedOrigin,
    app,
    room,
    scope: cleanScope,
    issuedAt,
    expiresAt,
    singleUse
  };
  return finalizeEvent(
    {
      kind: INVITE_TOKEN_KIND,
      created_at: issuedAt,
      tags: [
        ['aw-domain', INVITE_TOKEN_DOMAIN],
        ['d', id],
        ['p', recipient],
        ['origin', normalizedOrigin],
        ['app', app],
        ['room', room],
        ['expiration', String(expiresAt)]
      ],
      content: JSON.stringify(payload)
    },
    issuerSecretKey
  );
}

export function verifyInviteToken(
  token,
  {
    nowSec = Math.floor(Date.now() / 1000),
    clockSkewSec = DEFAULT_CLOCK_SKEW_SEC,
    maxTtlSec = MAX_TTL_SEC,
    allowInsecureOrigin = false
  } = {}
) {
  const clean = cloneCleanEvent(token);
  if (!clean || clean.kind !== INVITE_TOKEN_KIND) {
    return { ok: false, code: 'invalid_token_kind', message: 'Invalid invite token kind.' };
  }
  if (getTagValue(clean.tags, 'aw-domain') !== INVITE_TOKEN_DOMAIN) {
    return { ok: false, code: 'invalid_token_domain', message: 'Invalid invite token domain tag.' };
  }
  if (!verifyEvent(clean)) {
    return { ok: false, code: 'invalid_token_signature', message: 'Invite token signature is invalid.' };
  }
  let payload;
  try {
    payload = JSON.parse(clean.content);
  } catch {
    return { ok: false, code: 'invalid_token_payload', message: 'Invite token JSON is malformed.' };
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.v !== 1) {
    return { ok: false, code: 'invalid_token_version', message: 'Unsupported invite token version.' };
  }
  if (typeof payload.inviteId !== 'string' || !INVITE_ID_RE.test(payload.inviteId)) {
    return { ok: false, code: 'invalid_invite_id', message: 'Invalid inviteId.' };
  }
  if (!isHexPubkey(payload.recipient)) {
    return { ok: false, code: 'invalid_recipient', message: 'Invalid recipient pubkey.' };
  }
  let normalizedOrigin;
  try {
    normalizedOrigin = normalizeOrigin(payload.origin, { allowInsecureOrigin });
    validateAppAndRoom(payload.app, payload.room);
    validateScope(payload.scope);
  } catch (err) {
    return { ok: false, code: 'invalid_token_scope', message: err.message };
  }
  if (typeof payload.singleUse !== 'boolean') {
    return { ok: false, code: 'invalid_token_payload', message: 'Invalid singleUse flag.' };
  }
  if (!Number.isInteger(payload.issuedAt) || !Number.isInteger(payload.expiresAt)) {
    return { ok: false, code: 'invalid_token_time', message: 'Invalid token timestamps.' };
  }
  if (payload.issuedAt !== clean.created_at) {
    return { ok: false, code: 'token_tag_mismatch', message: 'Token created_at mismatch.' };
  }
  if (
    getTagValue(clean.tags, 'd') !== payload.inviteId ||
    getTagValue(clean.tags, 'p') !== payload.recipient ||
    getTagValue(clean.tags, 'origin') !== normalizedOrigin ||
    getTagValue(clean.tags, 'app') !== payload.app ||
    getTagValue(clean.tags, 'room') !== payload.room ||
    getTagValue(clean.tags, 'expiration') !== String(payload.expiresAt)
  ) {
    return { ok: false, code: 'token_tag_mismatch', message: 'Token tags do not match signed payload.' };
  }
  const ttl = payload.expiresAt - payload.issuedAt;
  if (ttl < 1 || ttl > maxTtlSec) {
    return { ok: false, code: 'invalid_token_ttl', message: 'Token TTL is out of bounds.' };
  }
  if (nowSec < payload.issuedAt - clockSkewSec) {
    return { ok: false, code: 'invite_not_yet_valid', message: 'Invite token is not yet valid.' };
  }
  if (nowSec >= payload.expiresAt) {
    return { ok: false, code: 'invite_expired', message: 'Invite token has expired.' };
  }
  return {
    ok: true,
    claims: {
      tokenId: clean.id,
      issuer: clean.pubkey,
      inviteId: payload.inviteId,
      recipient: payload.recipient,
      origin: normalizedOrigin,
      app: payload.app,
      room: payload.room,
      scope: [...payload.scope],
      issuedAt: payload.issuedAt,
      expiresAt: payload.expiresAt,
      singleUse: payload.singleUse
    }
  };
}

export function createNip17Invite({
  issuerSecretKey,
  recipientPubkey,
  origin,
  app,
  room,
  scope = ['room:join'],
  ttlSec = DEFAULT_TTL_SEC,
  singleUse = true,
  note = '',
  roomUrl = '',
  relayHint = '',
  subject = 'A-Worlds private room invite',
  inviteId,
  nowSec = Math.floor(Date.now() / 1000),
  allowInsecureOrigin = false
}) {
  if (typeof note !== 'string' || note.length > MAX_NOTE_LEN) {
    throw new Error(`Note must be a string up to ${MAX_NOTE_LEN} characters.`);
  }
  const normalizedOrigin = normalizeOrigin(origin, { allowInsecureOrigin });
  const safeRoomUrl = roomUrl
    ? validateRoomUrl(roomUrl, normalizedOrigin, { allowInsecureOrigin })
    : `${normalizedOrigin}/`;
  const token = createInviteToken({
    issuerSecretKey,
    recipientPubkey,
    origin: normalizedOrigin,
    app,
    room,
    scope,
    ttlSec,
    singleUse,
    inviteId,
    nowSec,
    allowInsecureOrigin
  });
  const recipient = normalizePubkey(recipientPubkey);
  const issuer = getPublicKey(issuerSecretKey);
  const envelope = {
    schema: INVITE_ENVELOPE_SCHEMA,
    note: note.trim(),
    roomUrl: safeRoomUrl,
    token
  };
  const recipientObj = relayHint ? { publicKey: recipient, relayUrl: relayHint } : { publicKey: recipient };
  const giftWrap = nip17.wrapEvent(
    issuerSecretKey,
    recipientObj,
    JSON.stringify(envelope),
    subject,
    undefined,
    nowSec
  );
  return { giftWrap, token, issuer, recipient, envelope };
}

export function unwrapNip17Invite(
  giftWrap,
  recipientSecretKey,
  {
    expectedIssuer,
    nowSec = Math.floor(Date.now() / 1000),
    clockSkewSec = DEFAULT_CLOCK_SKEW_SEC,
    allowInsecureOrigin = false
  } = {}
) {
  if (!(recipientSecretKey instanceof Uint8Array) || recipientSecretKey.length !== 32) {
    return { ok: false, code: 'invalid_key', message: 'recipientSecretKey must be a 32-byte Uint8Array.' };
  }
  const cleanWrap = cloneCleanEvent(giftWrap);
  if (!cleanWrap || cleanWrap.kind !== 1059) {
    return { ok: false, code: 'invalid_gift_wrap', message: 'Expected NIP-59 kind 1059 gift wrap.' };
  }
  if (!verifyEvent(cleanWrap)) {
    return { ok: false, code: 'invalid_gift_wrap_sig', message: 'Gift wrap signature is invalid.' };
  }
  let rumor;
  try {
    rumor = nip17.unwrapEvent(cleanWrap, recipientSecretKey);
  } catch {
    return { ok: false, code: 'unwrap_failed', message: 'Could not decrypt or verify NIP-17 gift wrap.' };
  }
  if (!rumor || rumor.kind !== 14) {
    return { ok: false, code: 'invalid_rumor_kind', message: 'Expected NIP-17 kind 14 private message.' };
  }
  const recipientPubkey = getPublicKey(recipientSecretKey);
  const addressedToRecipient =
    Array.isArray(rumor.tags) &&
    rumor.tags.some((t) => Array.isArray(t) && t[0] === 'p' && t[1] === recipientPubkey);
  if (!addressedToRecipient) {
    return { ok: false, code: 'recipient_tag_missing', message: 'NIP-17 message is not addressed to this recipient.' };
  }
  let envelope;
  try {
    envelope = JSON.parse(rumor.content);
  } catch {
    return { ok: false, code: 'invalid_envelope', message: 'Invite envelope JSON is malformed.' };
  }
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    return { ok: false, code: 'invalid_envelope', message: 'Invite envelope must be an object.' };
  }
  if (envelope.schema !== INVITE_ENVELOPE_SCHEMA) {
    return { ok: false, code: 'unsupported_schema', message: 'Unsupported invite envelope schema.' };
  }
  for (const key of Object.keys(envelope)) {
    if (FORBIDDEN_ENVELOPE_KEYS.has(key)) {
      return { ok: false, code: 'disallowed_payload_field', message: 'Invite envelope contains disallowed telemetry.' };
    }
  }
  const verified = verifyInviteToken(envelope.token, { nowSec, clockSkewSec, allowInsecureOrigin });
  if (!verified.ok) return verified;

  if (verified.claims.issuer !== rumor.pubkey) {
    return {
      ok: false,
      code: 'issuer_seal_mismatch',
      message: 'Invite token issuer does not match the authenticated NIP-17 sender.'
    };
  }
  if (verified.claims.recipient !== recipientPubkey) {
    return {
      ok: false,
      code: 'recipient_mismatch',
      message: 'Invite token recipient does not match this recipient key.'
    };
  }
  if (expectedIssuer) {
    const normalizedExpected = normalizePubkey(expectedIssuer);
    if (verified.claims.issuer !== normalizedExpected) {
      return { ok: false, code: 'unexpected_issuer', message: 'Invite issuer does not match expected issuer.' };
    }
  }
  try {
    validateRoomUrl(envelope.roomUrl, verified.claims.origin, { allowInsecureOrigin });
  } catch (err) {
    return { ok: false, code: 'invalid_room_url', message: err.message };
  }
  return {
    ok: true,
    rumor,
    envelope: {
      schema: envelope.schema,
      note: typeof envelope.note === 'string' ? envelope.note.slice(0, MAX_NOTE_LEN) : '',
      roomUrl: envelope.roomUrl,
      token: envelope.token
    },
    claims: verified.claims
  };
}

export function createAdmissionProof({
  recipientSecretKey,
  token,
  challenge,
  nowSec = Math.floor(Date.now() / 1000)
}) {
  if (!(recipientSecretKey instanceof Uint8Array) || recipientSecretKey.length !== 32) {
    throw new Error('recipientSecretKey must be a 32-byte Uint8Array.');
  }
  if (!token || typeof token.id !== 'string' || typeof token.content !== 'string') {
    throw new Error('Valid invite token is required.');
  }
  if (!challenge || typeof challenge.challengeId !== 'string' || typeof challenge.nonce !== 'string') {
    throw new Error('Valid server challenge is required.');
  }
  const parsedToken = JSON.parse(token.content);
  if (!parsedToken || typeof parsedToken.inviteId !== "string" || !INVITE_ID_RE.test(parsedToken.inviteId)) {
    throw new Error("Invite token payload is missing a valid inviteId.");
  }
  const payload = {
    v: 1,
    challengeId: challenge.challengeId,
    nonce: challenge.nonce,
    origin: challenge.origin,
    app: challenge.app,
    room: challenge.room,
    inviteId: parsedToken.inviteId,
    tokenId: token.id
  };
  return finalizeEvent(
    {
      kind: ADMISSION_PROOF_KIND,
      created_at: nowSec,
      tags: [
        ['aw-domain', ADMISSION_PROOF_DOMAIN],
        ['challenge', challenge.challengeId],
        ['d', parsedToken.inviteId],
        ['origin', challenge.origin],
        ['app', challenge.app],
        ['room', challenge.room]
      ],
      content: JSON.stringify(payload)
    },
    recipientSecretKey
  );
}

export function verifyAdmissionProof(
  proof,
  {
    expectedRecipient,
    challenge,
    inviteId,
    tokenId,
    clockSkewSec = DEFAULT_CLOCK_SKEW_SEC
  }
) {
  const clean = cloneCleanEvent(proof);
  if (!clean || clean.kind !== ADMISSION_PROOF_KIND) {
    return { ok: false, code: 'invalid_proof_kind', message: 'Invalid admission proof kind.' };
  }
  if (getTagValue(clean.tags, 'aw-domain') !== ADMISSION_PROOF_DOMAIN) {
    return { ok: false, code: 'invalid_proof_domain', message: 'Invalid admission proof domain tag.' };
  }
  if (!verifyEvent(clean)) {
    return { ok: false, code: 'invalid_proof_signature', message: 'Admission proof signature is invalid.' };
  }
  if (clean.pubkey !== expectedRecipient) {
    return {
      ok: false,
      code: 'recipient_mismatch',
      message: 'Admission proof signer does not match the invite token recipient.'
    };
  }
  let payload;
  try {
    payload = JSON.parse(clean.content);
  } catch {
    return { ok: false, code: 'invalid_proof_payload', message: 'Admission proof JSON is malformed.' };
  }
  if (
    !payload ||
    typeof payload !== 'object' ||
    payload.v !== 1 ||
    payload.challengeId !== challenge.challengeId ||
    payload.nonce !== challenge.nonce ||
    payload.origin !== challenge.origin ||
    payload.app !== challenge.app ||
    payload.room !== challenge.room ||
    payload.inviteId !== inviteId ||
    payload.tokenId !== tokenId
  ) {
    return { ok: false, code: 'proof_binding_mismatch', message: 'Admission proof does not match challenge or token.' };
  }
  if (
    getTagValue(clean.tags, 'challenge') !== challenge.challengeId ||
    getTagValue(clean.tags, 'd') !== inviteId ||
    getTagValue(clean.tags, 'origin') !== challenge.origin ||
    getTagValue(clean.tags, 'app') !== challenge.app ||
    getTagValue(clean.tags, 'room') !== challenge.room
  ) {
    return { ok: false, code: 'proof_tag_mismatch', message: 'Admission proof tags do not match signed payload.' };
  }
  if (
    clean.created_at < challenge.issuedAt - clockSkewSec ||
    clean.created_at > challenge.expiresAt + clockSkewSec
  ) {
    return { ok: false, code: 'proof_timestamp_out_of_range', message: 'Admission proof timestamp outside challenge window.' };
  }
  return { ok: true, proofId: clean.id, recipient: clean.pubkey };
}
