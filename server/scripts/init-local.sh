#!/bin/sh
set -eu

# Generate a strong random TURN shared secret and self-signed local TLS certs
# for local loopback testing only. Never use self-signed certs in production.

BASE_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
SECRETS_DIR="${1:-$BASE_DIR/secrets}"
CERTS_DIR="${2:-$BASE_DIR/certs}"
CN="${3:-localhost}"

umask 077
mkdir -p "$SECRETS_DIR" "$CERTS_DIR"
chmod 0700 "$SECRETS_DIR" "$CERTS_DIR"

if [ ! -f "$SECRETS_DIR/turn.secret" ]; then
  openssl rand -hex 32 > "$SECRETS_DIR/turn.secret"
  chmod 0644 "$SECRETS_DIR/turn.secret"
  printf 'Created %s/turn.secret (64 hex chars)\n' "$SECRETS_DIR"
else
  printf 'Keeping existing %s/turn.secret\n' "$SECRETS_DIR"
fi

gen_cert() {
  name="$1"
  if [ ! -f "$CERTS_DIR/$name.pem" ] || [ ! -f "$CERTS_DIR/$name.key" ]; then
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 \
      -nodes -days 30 \
      -subj "/CN=$CN" \
      -addext "subjectAltName=DNS:$CN,IP:127.0.0.1" \
      -keyout "$CERTS_DIR/$name.key" \
      -out "$CERTS_DIR/$name.pem" 2>/dev/null
    chmod 0644 "$CERTS_DIR/$name.pem" "$CERTS_DIR/$name.key"
    printf 'Created self-signed %s/%s.{pem,key} for %s\n' "$CERTS_DIR" "$name" "$CN"
  else
    printf 'Keeping existing %s/%s.{pem,key}\n' "$CERTS_DIR" "$name"
  fi
}

gen_cert signalling
gen_cert turn

printf 'Note: files use 0644 so rootless Podman non-root users can read read-only mounts;\n'
printf 'tighten ownership/ACLs (e.g. 0640 with dedicated service GID) on shared hosts.\n'
