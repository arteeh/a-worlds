import { mkdir, open, readdir, readFile, unlink, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { assertExplicitPath } from './keys.mjs';

function hashKey(id) {
  return createHash('sha256').update(String(id), 'utf8').digest('hex');
}

export async function createFileReplayStore(dirPath) {
  const root = assertExplicitPath(dirPath, 'replay store directory');
  const invitesDir = join(root, 'invites');
  const challengesDir = join(root, 'challenges');
  await mkdir(invitesDir, { recursive: true, mode: 0o700 });
  await mkdir(challengesDir, { recursive: true, mode: 0o700 });

  async function consumeIn(bucketDir, id, expiresAt, nowSec) {
    const hash = hashKey(id);
    const filePath = join(bucketDir, `${hash}.json`);
    let fh;
    try {
      // O_CREAT | O_EXCL guarantees kernel-level atomic consume across concurrent
      // requests and server processes; durability persists across restarts.
      fh = await open(filePath, 'wx', 0o600);
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        return { ok: false, replayed: true };
      }
      throw err;
    }
    try {
      const record = JSON.stringify({ hash, consumedAt: nowSec, expiresAt }) + '\n';
      await fh.writeFile(record, 'utf8');
      await fh.sync();
    } finally {
      await fh.close();
    }
    return { ok: true, replayed: false };
  }

  async function hasIn(bucketDir, id) {
    const filePath = join(bucketDir, `${hashKey(id)}.json`);
    try {
      await access(filePath);
      return true;
    } catch {
      return false;
    }
  }

  async function pruneDir(bucketDir, cutoffSec) {
    let removed = 0;
    const entries = await readdir(bucketDir);
    for (const name of entries) {
      if (!name.endsWith('.json')) continue;
      const fullPath = join(bucketDir, name);
      try {
        const parsed = JSON.parse(await readFile(fullPath, 'utf8'));
        if (typeof parsed.expiresAt === 'number' && parsed.expiresAt < cutoffSec) {
          await unlink(fullPath);
          removed += 1;
        }
      } catch {
        // Leave unreadable entries intact rather than risking premature replay allowance.
      }
    }
    return removed;
  }

  return {
    dirPath: root,
    consumeInvite(inviteId, expiresAt, nowSec = Math.floor(Date.now() / 1000)) {
      return consumeIn(invitesDir, inviteId, expiresAt, nowSec);
    },
    consumeChallenge(challengeId, expiresAt, nowSec = Math.floor(Date.now() / 1000)) {
      return consumeIn(challengesDir, challengeId, expiresAt, nowSec);
    },
    hasInvite(inviteId) {
      return hasIn(invitesDir, inviteId);
    },
    hasChallenge(challengeId) {
      return hasIn(challengesDir, challengeId);
    },
    async prune(nowSec = Math.floor(Date.now() / 1000), graceSec = 60) {
      const cutoff = nowSec - graceSec;
      const invites = await pruneDir(invitesDir, cutoff);
      const challenges = await pruneDir(challengesDir, cutoff);
      return { invites, challenges };
    }
  };
}

export function createMemoryReplayStore() {
  const invites = new Map();
  const challenges = new Map();

  function consumeMap(map, id, expiresAt, nowSec) {
    const hash = hashKey(id);
    if (map.has(hash)) return { ok: false, replayed: true };
    map.set(hash, { consumedAt: nowSec, expiresAt });
    return { ok: true, replayed: false };
  }

  function pruneMap(map, cutoff) {
    let removed = 0;
    for (const [k, v] of map.entries()) {
      if (v.expiresAt < cutoff) {
        map.delete(k);
        removed += 1;
      }
    }
    return removed;
  }

  return {
    async consumeInvite(inviteId, expiresAt, nowSec = Math.floor(Date.now() / 1000)) {
      return consumeMap(invites, inviteId, expiresAt, nowSec);
    },
    async consumeChallenge(challengeId, expiresAt, nowSec = Math.floor(Date.now() / 1000)) {
      return consumeMap(challenges, challengeId, expiresAt, nowSec);
    },
    async hasInvite(inviteId) {
      return invites.has(hashKey(inviteId));
    },
    async hasChallenge(challengeId) {
      return challenges.has(hashKey(challengeId));
    },
    async prune(nowSec = Math.floor(Date.now() / 1000), graceSec = 60) {
      const cutoff = nowSec - graceSec;
      return {
        invites: pruneMap(invites, cutoff),
        challenges: pruneMap(challenges, cutoff)
      };
    }
  };
}
