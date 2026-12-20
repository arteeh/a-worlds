# Set up a multiplayer server

Static A-Worlds sites work completely solo. When you want visitors on two or more sites to meet in real time (tracked pose, optional voice, shared portals, or nearby avatar sharing), run your own signalling and TURN relay using the self-hosted package in [`server/`](../../server/).

A-Worlds ships **no default public multiplayer deployment and no fixed credentials**. Every operator configures their own origins, TLS certificates, and shared TURN secret; the containers fail closed if any required setting is missing.

## Architecture

- **Static world sites** (e.g. `https://hub.example.org` and `https://garden.example.org`): serve HTML, assets, and [`libraries/presence/presence.js`](../../libraries/presence/README.md).
- **Signalling (`server/signalling/`)**: Bun 1.5 AOT-compiled native binary (`bun compile --trim`) running `socket.io@4.8.4` and `open-easyrtc@2.1.8` over HTTPS (default port `8443`). It accepts only configured origins, isolates each origin into its own EasyRTC application and room, and issues short-lived HMAC-SHA1 TURN credentials.
- **TURN / STUN (`server/turn/`)**: pinned `docker.io/coturn/coturn:4.19.2-r0` container running as `nobody`. It relays WebRTC media/data when direct peer-to-peer NAT traversal fails (symmetric NATs, corporate firewalls, mobile carriers).

## Prerequisites

- A Linux host with Docker Compose v2 or Podman Compose (`podman-compose` / `podman compose`).
- DNS records for your signalling and TURN hostnames (for example `multiplayer.example.org` and `turn.example.org`; they may point to the same server IP).
- Valid TLS certificates for both hostnames (for example from Let's Encrypt / ACME). Browsers reject self-signed certificates for WebSockets and TURNS unless explicitly trusted.
- Open firewall ports on your public interface:
  - `TCP 8443` (or `TCP 443` behind a TLS reverse proxy) — signalling HTTPS/WSS
  - `UDP 3478` and `TCP 3478` — STUN / TURN
  - `TCP 5349` — TURN over TLS (`turns:`)
  - `UDP 49152–49252` (or your configured `TURN_MIN_PORT`–`TURN_MAX_PORT`) — TURN media relay ports

> **Note on cloud/NAT hosts:** If your host sits behind NAT (common on cloud VMs), set `TURN_EXTERNAL_IP=PUBLIC_IP` (or `PUBLIC_IP/PRIVATE_IP` when needed) in `.env` so coturn advertises its reachable public address. For high-concurrency deployments with wide relay port ranges, run the `turn` service with `network_mode: host` instead of userland port forwarding, keep `TURN_LISTENING_IP` bound to your intended interface, and enforce port rules in the host firewall.

## 1. Configure secrets, certificates, and `.env`

Start from [`server/.env.example`](../../server/.env.example):

```bash
cd server
cp .env.example .env
mkdir -p secrets certs
chmod 0700 secrets certs
```

Generate a random shared secret (at least 32 characters; shared by `signalling` and `turn` via read-only file mounts, never passed on the command line or committed to git):

```bash
openssl rand -hex 32 > secrets/turn.secret
```

Place or symlink your TLS certificate chain and private key (or point `TLS_*_HOST_PATH` and `TURN_*_HOST_PATH` in `.env` directly to your ACME live files).

### File permissions & SELinux notes

Both containers run as unprivileged users (`1000:1000` for `signalling`, `65534:65534` `nobody` for `turn`) with read-only root filesystems:

- **Docker / non-SELinux hosts**: Keep `secrets/` and `certs/` mode `0700` (or owned by a dedicated service group with `0640` files readable by UID `1000` and `65534`, e.g. via POSIX ACLs `setfacl -m u:1000:r,u:65534:r`).
- **Rootless Podman / SELinux hosts (Fedora, RHEL, Rocky)**: Mounts from dedicated `./secrets` and `./certs` folders need `SECRET_MOUNT_OPTS=ro,z` in `.env`. Do **not** set `:z` on shared system paths like `/etc/letsencrypt`; copy renewed certs into `./certs/` via an ACME deploy hook instead.

### Two-origin `.env` example

Edit `server/.env` with your own domains:

```env
ALLOWED_ORIGINS=hub=https://hub.example.org,garden=https://garden.example.org

SIGNALLING_BIND_IP=0.0.0.0
SIGNALLING_PORT=8443
SIGNALLING_TLS=1
ROOM_CAPACITY=40

TURN_HOST=turn.example.org
TURN_REALM=turn.example.org
TURN_BIND_IP=0.0.0.0
TURN_PORT=3478
TURN_TLS=1
TURN_TLS_PORT=5349
TURN_TTL_SECONDS=3600
TURN_MIN_PORT=49152
TURN_MAX_PORT=49252
TURN_LOG_MODE=none
```

If you terminate signalling TLS at a reverse proxy (Caddy/Nginx) on the same host, keep `SIGNALLING_BIND_IP=127.0.0.1`, set `SIGNALLING_TLS=0`, proxy WebSocket upgrades (`Upgrade` / `Connection`) to `http://127.0.0.1:8443`, and keep `TURN_TLS=1` so `turns:` stays encrypted end to end.

## 2. Build and start

```bash
docker compose up -d --build
# or:
podman compose up -d --build
```

Check container status and health:

```bash
docker compose ps
curl -fsS https://multiplayer.example.org:8443/health
# ok
```

Confirm that `/easyrtc/easyrtc.js` and `/` return `404 not found` (EasyRTC APIs, demos, and session cookies are disabled).

## 3. Connect your two world sites

In each site's HTML, point `presence.js` at your signalling URL and matching room name:

Site 1 (`https://hub.example.org`):

```html
<meta name="presence-server" content="https://multiplayer.example.org:8443" />
<script src="libraries/presence/presence.js" data-room="hub"></script>
```

Site 2 (`https://garden.example.org`):

```html
<meta name="presence-server" content="https://multiplayer.example.org:8443" />
<script src="libraries/presence/presence.js" data-room="garden"></script>
```

Every `data-room` value must match the room name paired with that exact origin in `ALLOWED_ORIGINS`.

## Privacy and log handling

- **TURN logs off by default**: `TURN_LOG_MODE=none` configures coturn with `simple-log`, `log-file=/dev/null`, and `no-stdout-log`, preventing client IP addresses and allocation metadata from accumulating in container logs or `/var/tmp`.
- **Minimal signalling logs**: `relay.mjs` logs only a one-line startup summary and operational errors; it does not log HTTP access lines, client IPs, `Origin` headers, or secrets. Container log rotation is capped (`max-size: 5m`, `max-file: 2`).
- **Optional anonymous counters & built-in `/statistics`**: Disk persistence is disabled by default (`COUNTS_FILE=` empty). If you mount a writable data volume and set `COUNTS_FILE=/data/counts.json`, only aggregate daily room visit and unique counts are stored. Rolling 30-day unique deduplication uses a random 32-byte in-memory HMAC key and daily in-memory digest buckets (pruned after 30 days); raw IPs and hashes are never written to disk. The built-in `/` HTML status & statistics page (also at `/statistics` and `/statistics.json`; disable via `STATISTICS_ENABLED=0`) exposes only aggregate counts, online room occupancy, and non-secret transport diagnostics. Only set `TRUST_PROXY_IP_HEADER` (e.g. `cf-connecting-ip` or `x-forwarded-for`) when signalling sits behind a trusted reverse proxy that strips client-supplied headers.
- **SSRF protection**: `turn/start-turn.sh` denies relaying to RFC 1918, loopback, link-local, cloud metadata (`169.254.0.0/16`), CGNAT, multicast, and IPv6 ULA/link-local addresses by default.

## Clean-deployment verification checklist

Run all four checks from a clean deployment before announcing your server:

### 1. Two networks

1. Open Site 1 (`https://hub.example.org`) on a desktop or headset on your main Wi-Fi / LAN.
2. Open Site 1 on a second device on a completely separate network (for example a phone on cellular data, not the same Wi-Fi).
3. Confirm both clients reach `aw-room-ready`, see each other's avatar/pose move smoothly, and leave cleanly when one tab closes.

### 2. Forced relay (TURN verification)

Direct peer-to-peer often succeeds on permissive home networks, hiding a broken TURN server until someone joins behind a strict NAT. Force relay-only ICE to prove TURN works end to end:

1. Temporarily load Site 1 with `data-relay-only="true"` on the `presence.js` script tag (or `<meta name="presence-relay-only" content="true">`), or call `window.AWorldsRoom.connect({ relayOnly: true })` from the browser console on both clients.
2. Open `chrome://webrtc-internals` (Chromium) or `about:webrtc` (Firefox) and inspect the active `candidate-pair` stats.
3. Confirm both `localCandidateType` and `remoteCandidateType` are `relay`, and verify pose updates (and optional voice) continue working across the two networks.
4. Remove the temporary `relay-only` override after verifying.

### 3. Restart recovery

1. While two clients are connected in Site 1, restart both containers:
   ```bash
   docker compose restart signalling turn
   ```
2. Confirm `/health` returns `ok` within a few seconds.
3. Confirm both connected browser tabs receive `aw-room-disconnect`, reconnect automatically via `presence.js` backoff without a page reload, obtain fresh TURN REST credentials, and resume pose sync.
4. Verify a brand-new tab can join immediately after the restart.

### 4. Room isolation

1. Open Site 1 (`https://hub.example.org`, room `hub`) in Browser A and Site 2 (`https://garden.example.org`, room `garden`) in Browser B.
2. Confirm neither browser sees peers from the other site (`AWorldsRoom.peers()` stays empty across sites).
3. Verify an unlisted origin is rejected at the Socket.IO handshake (`403`):
   ```bash
   curl -i -H "Origin: https://unlisted.example.org" \
     "https://multiplayer.example.org:8443/socket.io/?EIO=4&transport=polling"
   ```
4. Verify a Site 1 page that changes `data-room="garden"` is rejected by EasyRTC `authenticate` / `roomJoin` (`Wrong application` / `Wrong room`).

## Diagnosis

| Symptom                                                                     | Likely cause                                                           | What to check                                                                                                                                                                                                                            |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Container exits immediately on start                                        | Fail-closed config check                                               | Run `docker compose logs signalling turn`. Look for missing `ALLOWED_ORIGINS`, `TURN_HOST`, `TURN_REALM`, unreadable `/run/secrets/*`, or a secret shorter than 32 characters.                                                           |
| Browser shows CORS / `403` on `/socket.io/`                                 | Origin mismatch or trailing slash                                      | `ALLOWED_ORIGINS` must match `window.location.origin` exactly (scheme, host, port, no path or trailing slash).                                                                                                                           |
| Clients connect to signalling but never see each other on separate networks | TURN unreachable, wrong `TURN_EXTERNAL_IP`, or UDP relay ports blocked | Run the forced-relay test above. Check host and cloud firewalls for `3478/udp`, `3478/tcp`, `5349/tcp`, and `TURN_MIN_PORT–TURN_MAX_PORT/udp`. Verify `TURN_EXTERNAL_IP` on NAT VMs.                                                     |
| TURN returns `401 Unauthorized` or `438 Stale Nonce`                        | Secret mismatch or host clock skew                                     | Confirm both containers mount the exact same `turn.secret` file with no trailing spaces, and verify NTP time sync (`timedatectl status`).                                                                                                |
| `Permission denied` reading `/run/secrets/*` on Fedora/RHEL/Podman          | Host file permissions or SELinux label                                 | Check file mode/ACLs for UID `1000` and `65534`, and set `SECRET_MOUNT_OPTS=ro,z` for dedicated `./secrets` and `./certs` folders.                                                                                                       |
| Need temporary TURN diagnostics                                             | `TURN_LOG_MODE=none` suppresses session logs                           | Temporarily set `TURN_LOG_MODE=stdout` in `.env`, run `docker compose up -d turn`, inspect `docker compose logs -f turn`, then **immediately revert to `TURN_LOG_MODE=none`** and recreate the container so client IPs are not retained. |

## Upgrades and rotation

### Upgrading containers and libraries

1. **Keep signalling and client versions aligned**: `server/signalling/package.json` pins `socket.io@4.8.4` and `open-easyrtc@2.1.8` to match the SRI-pinned client scripts in `libraries/presence/presence.js`. Update both together when bumping major/minor protocol versions.
2. **Pin coturn tags**: `server/turn/Containerfile` pins `docker.io/coturn/coturn:4.19.2-r0`. Before upgrading coturn, test `server/turn/start-turn.sh` against the new tag in a local loopback container to confirm flag compatibility (note: coturn `4.19.2-r0` does not accept `--no-dtls` or `--no-cli`, and requires `NET_BIND_SERVICE` when running as `nobody`).
3. **Rebuild and verify**:
   ```bash
   bun fmt --check
   bun lint
   cd server
   docker compose build --pull
   docker compose up -d
   curl -fsS https://multiplayer.example.org:8443/health
   ```
   Then re-run the forced-relay and restart checks.

### Rotating TLS certificates and TURN secrets

- **TLS certificate renewal**: Both `signalling` and `turn` load PEM files at startup. After ACME renews certificates (and copies them to `./certs/` if applicable), run:
  ```bash
  docker compose restart signalling turn
  ```
- **TURN shared secret rotation**: Generate a new 64-hex secret into `secrets/turn.secret.new`, atomically replace `secrets/turn.secret` (`mv secrets/turn.secret.new secrets/turn.secret`), and restart both services together (`docker compose restart turn signalling`). Active peers refresh credentials on reconnect, and existing relayed sessions expire within `TURN_TTL_SECONDS`.

Local-only browser check: when both peers and coturn run on the same host, set TURN_ALLOW_LOOPBACK_PEERS=1 in the isolated test stack only. This pins relay candidates to 127.0.0.1 for that test and keeps the private LAN denylist intact. Never enable it on a network-facing deployment.
