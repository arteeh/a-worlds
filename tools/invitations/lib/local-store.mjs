import { mkdir, open, readFile, rename, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { assertExplicitPath, normalizePubkey } from './keys.mjs';
import { normalizeOrigin } from './invite.mjs';

const STATE_FILE = 'local-state.json';

function emptyState() {
  return {
    schema: 'a-worlds.invitations-local.v1',
    friends: [],
    savedSites: [],
    relays: []
  };
}

export async function createLocalStore(stateDir) {
  const dir = assertExplicitPath(stateDir, 'state directory');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const filePath = join(dir, STATE_FILE);

  async function readState() {
    try {
      const raw = await readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.schema !== 'a-worlds.invitations-local.v1') {
        return emptyState();
      }
      return {
        schema: parsed.schema,
        friends: Array.isArray(parsed.friends) ? parsed.friends : [],
        savedSites: Array.isArray(parsed.savedSites) ? parsed.savedSites : [],
        relays: Array.isArray(parsed.relays) ? parsed.relays : []
      };
    } catch (err) {
      if (err && err.code === 'ENOENT') return emptyState();
      throw err;
    }
  }

  async function writeState(state) {
    const tmpPath = join(dir, `.state-${randomBytes(8).toString('hex')}.tmp`);
    const fh = await open(tmpPath, 'wx', 0o600);
    try {
      await fh.writeFile(JSON.stringify(state, null, 2) + '\n', 'utf8');
      await fh.sync();
    } finally {
      await fh.close();
    }
    await rename(tmpPath, filePath);
    await chmod(filePath, 0o600);
  }

  return {
    dir,
    filePath,
    async getSnapshot() {
      return readState();
    },
    async addFriend({ pubkey, label = '' }) {
      const cleanPubkey = normalizePubkey(pubkey);
      const state = await readState();
      const existing = state.friends.find((f) => f.pubkey === cleanPubkey);
      if (existing) {
        if (label) existing.label = String(label).slice(0, 64);
      } else {
        state.friends.push({
          pubkey: cleanPubkey,
          label: String(label || '').slice(0, 64),
          addedAt: Math.floor(Date.now() / 1000)
        });
      }
      await writeState(state);
      return state.friends;
    },
    async addSavedSite({ url, title = '', allowInsecureOrigin = false }) {
      const parsed = new URL(url);
      normalizeOrigin(parsed.origin, { allowInsecureOrigin });
      const state = await readState();
      if (!state.savedSites.some((s) => s.url === parsed.toString())) {
        state.savedSites.push({
          url: parsed.toString(),
          title: String(title || parsed.hostname).slice(0, 64)
        });
        await writeState(state);
      }
      return state.savedSites;
    },
    async canVisitLocally(url, { allowInsecureOrigin = false } = {}) {
      // Local site visits never consult Nostr relays.
      const parsed = new URL(url);
      const origin = normalizeOrigin(parsed.origin, { allowInsecureOrigin });
      const state = await readState();
      const saved = state.savedSites.find((s) => s.url === parsed.toString()) || null;
      return {
        ok: true,
        requiresRelay: false,
        url: parsed.toString(),
        origin,
        saved,
        friendCount: state.friends.length
      };
    }
  };
}
