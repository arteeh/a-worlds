// Run separately from the public service. Every configured room requires admission.
import { pathToFileURL } from 'node:url';
import { startRelay } from '../../server/signalling/relay.mjs';
import { loadConfig } from '../../server/signalling/config.mjs';
import { createAdmissionGate } from './lib/admission.mjs';
import { createHttpChallengeHandler } from './lib/middleware.mjs';
import { createFileReplayStore } from './lib/replay-store.mjs';

export async function startPrivateRooms({config = loadConfig(), replayDir, issuers} = {}) {
  if (!Array.isArray(issuers) || !issuers.length || !replayDir) throw Error('Specify trusted issuers and a persistent replay directory');
  const privateRooms = Array.from(config.allowedOrigins, ([origin, room]) => {
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(room)) throw Error('Use an EasyRTC-compatible private room name');
    return {origin, room, app: room, trustedIssuers: issuers};
  });
  const replayStore = await createFileReplayStore(replayDir);
  const gate = createAdmissionGate({privateRooms, replayStore});
  const admitted = new WeakMap();
  return startRelay({config, admission: {
    handleHttp: createHttpChallengeHandler(gate),
    async authorizeSocket(socket, next) {
      // The server selects the room from its policy. Never rely on a client
      // flag or room name to decide whether admission is required.
      const origin = socket.handshake.headers.origin;
      const room = config.allowedOrigins.get(origin);
      const {token, proof} = socket.handshake.auth || {};
      try {
        const result = await gate.verifyAndAdmit({origin, app:room, room, token, proof});
        if (!result.ok) return next(new Error(result.code));
        admitted.set(socket, result.admission);
      } catch {
        return next(new Error('admission_error'));
      }
      next();
    },
    isAdmitted(socket, origin, room) {
      return gate.isAdmissionActive(admitted.get(socket), {origin, app:room, room});
    }
  }});
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const service = await startPrivateRooms({
    replayDir: process.env.AW_REPLAY_DIR,
    issuers: process.env.AW_TRUSTED_ISSUERS?.split(',').map(s=>s.trim())
  });
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => service.close().finally(() => process.exit(0)));
}
