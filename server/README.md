# `server/` — Self-Hosted Multiplayer Signalling & TURN

Portable, fail-closed container stack for running your own A-Worlds room presence signalling server (`open-easyrtc@2.1.8` + `socket.io@4.8.4`) alongside a hardened `coturn` (`4.19.2-r0`) STUN/TURN relay for two or more origins.

See the full operator walkthrough, verification checklist, diagnosis steps, and upgrade instructions in [docs/guides/multiplayer.md](../docs/guides/multiplayer.md).

## Layout

| File                        | Purpose                                                                                                                 |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `compose.yml`               | Portable Docker Compose / Podman Compose stack for `signalling` and `turn`                                              |
| `.env.example`              | Operator-owned configuration template (fail-closed until configured)                                                    |
| `signalling/Containerfile`  | Multi-stage `oven/bun:1.5.0-alpine` AOT build (`bun compile --trim`) into minimal non-root `alpine:3.24` image          |
| `signalling/config.mjs`     | Fail-closed config parser (strict HTTPS origins, PEM/secret validation)                                                 |
| `signalling/ice.mjs`        | Cloudflare STUN default (`STUN_URLS`) plus ephemeral HMAC-SHA1 TURN REST credential generator and verifier              |
| `signalling/counters.mjs`   | Anonymous visit & rolling 30-day unique counter store (optional JSON persistence; no IPs persisted)                     |
| `signalling/statistics.mjs` | Minimal built-in `/` (`/statistics`) HTML & `/statistics.json` diagnostics view (zero JS, no PII/secrets)               |
| `signalling/relay.mjs`      | Minimal HTTPS/HTTP signalling relay with 1:1 origin-to-app/room isolation                                               |
| `turn/Containerfile`        | Pinned `docker.io/coturn/coturn:4.19.2-r0` image running as `nobody`                                                    |
| `turn/start-turn.sh`        | Reads secret file, writes `0600` tmpfs config (never passes secrets on CLI), enforces SSRF peer blocks and privacy logs |
| `scripts/init-local.sh`     | Generates a random 64-hex TURN secret and self-signed certs for local loopback testing                                  |

## Quick start

1. Copy `.env.example` to `.env` and set your own `ALLOWED_ORIGINS`, `TURN_HOST`, `TURN_REALM`, certificate paths, and bind IPs:
   ```bash
   cd server
   cp .env.example .env
   ```
2. Generate a strong shared secret (at least 32 characters, never committed):
   ```bash
   mkdir -p secrets && chmod 0700 secrets
   openssl rand -hex 32 > secrets/turn.secret
   ```
   For local loopback tests only, `./scripts/init-local.sh` creates both `secrets/turn.secret` and self-signed certs in `./certs/`.
3. Point `TLS_CERT_HOST_PATH`, `TLS_KEY_HOST_PATH`, `TURN_CERT_HOST_PATH`, and `TURN_KEY_HOST_PATH` to valid operator-owned TLS certificates (for example from ACME/Let's Encrypt). On SELinux hosts (Fedora/RHEL/Podman) using dedicated `./secrets` and `./certs` folders, set `SECRET_MOUNT_OPTS=ro,z`.
4. Build and start:
   ```bash
   docker compose up -d --build
   # or: podman compose up -d --build
   ```
5. Verify health:
   ```bash
   curl -fsS https://multiplayer.example.org:8443/health
   # ok
   ```

## Security & privacy defaults

- **Fail closed**: No public fallback domains or default credentials exist in code. Missing `ALLOWED_ORIGINS`, `TURN_HOST`, `TURN_REALM`, TLS certs (when TLS is enabled), or a weak/placeholder TURN secret stops startup immediately.
- **Localhost-only default binding**: `SIGNALLING_BIND_IP` and `TURN_BIND_IP` default to `127.0.0.1` so an unfinished `.env` does not expose external ports.
- **Per-origin isolation**: Each entry in `ALLOWED_ORIGINS` (`room=https://origin`) gets its own EasyRTC application and room; unknown origins are rejected (`403`) at handshake and cross-room joins fail.
- **No session cookies or EasyRTC demos**: `apiEnable`, `demosEnable`, `roomDefaultEnable`, `sessionEnable`, and `sessionCookieEnable` are all disabled; only `/health` and (when `STATISTICS_ENABLED=1`, the default) `/`, `/statistics`, and `/statistics.json` respond, while all other HTTP paths return `404`.
- **Hardened containers**: Both services run non-root (`1000:1000` `relay` / `65534:65534` `nobody`), `read_only: true`, `cap_drop: [ALL]` (`turn` adds only `NET_BIND_SERVICE`), `no-new-privileges:true`, bounded `tmpfs`, memory, and PID limits.
- **SSRF protection**: `turn/start-turn.sh` denies RFC 1918, loopback, link-local, CGNAT, metadata, multicast, and IPv6 ULA/link-local peer ranges by default and enforces `unauthorized-ratelimit=enforce`.
- **Privacy logs**: Coturn defaults to `TURN_LOG_MODE=none` (`simple-log`, `log-file=/dev/null`, `no-stdout-log`). Signalling logs only startup status and error messages, never client IPs, headers, or secrets. Disk persistence for visit counters is off unless `COUNTS_FILE` is set, and rolling 30-day unique deduplication keeps its random HMAC key and daily digest buckets only in memory (never written to disk).
