#!/bin/sh
set -eu
umask 077

fail() {
  printf 'TURN startup failed: %s\n' "$1" >&2
  exit 1
}

is_uint() {
  case "$1" in
    ''|*[!0-9]*) return 1 ;;
    *) return 0 ;;
  esac
}

has_placeholder() {
  case "$1" in
    *CHANGE_ME*|*REPLACE_ME*|*YOUR_SECRET*|*SECRET_HERE*|*'<'*|*'>'*) return 0 ;;
    *) return 1 ;;
  esac
}

has_whitespace() {
  case "$1" in
    *[[:space:]]*) return 0 ;;
    *) return 1 ;;
  esac
}

TURN_REALM="${TURN_REALM:-}"
[ -n "$TURN_REALM" ] || fail "TURN_REALM is required"
! has_whitespace "$TURN_REALM" || fail "TURN_REALM must not contain whitespace"
! has_placeholder "$TURN_REALM" || fail "TURN_REALM contains a placeholder value"

TURN_SECRET_FILE="${TURN_SECRET_FILE:-/run/secrets/turn_secret}"
[ -r "$TURN_SECRET_FILE" ] || fail "TURN_SECRET_FILE is missing or unreadable ($TURN_SECRET_FILE)"
TURN_SECRET="$(tr -d '\r' < "$TURN_SECRET_FILE")"
# Strip a single trailing newline if present while rejecting embedded newlines/spaces.
TURN_SECRET="${TURN_SECRET%"$(printf '\n')"}"
[ "${#TURN_SECRET}" -ge 32 ] || fail "TURN shared secret must be at least 32 characters"
! has_whitespace "$TURN_SECRET" || fail "TURN shared secret must not contain whitespace or newlines"
! has_placeholder "$TURN_SECRET" || fail "TURN shared secret contains a placeholder value"

TURN_LISTENING_IP="${TURN_LISTENING_IP:-0.0.0.0}"
! has_whitespace "$TURN_LISTENING_IP" || fail "TURN_LISTENING_IP is invalid"

TURN_PORT="${TURN_PORT:-3478}"
TURN_TLS="${TURN_TLS:-1}"
TURN_TLS_PORT="${TURN_TLS_PORT:-5349}"
TURN_MIN_PORT="${TURN_MIN_PORT:-49152}"
TURN_MAX_PORT="${TURN_MAX_PORT:-49252}"
TURN_TOTAL_QUOTA="${TURN_TOTAL_QUOTA:-100}"
TURN_USER_QUOTA="${TURN_USER_QUOTA:-12}"
TURN_MAX_BPS="${TURN_MAX_BPS:-1000000}"
TURN_EXTERNAL_IP="${TURN_EXTERNAL_IP:-}"
TURN_ALLOW_LOOPBACK_PEERS="${TURN_ALLOW_LOOPBACK_PEERS:-0}"
TURN_LOG_MODE="${TURN_LOG_MODE:-none}"
TURN_CERT_FILE="${TURN_CERT_FILE:-/run/secrets/turn_cert}"
TURN_KEY_FILE="${TURN_KEY_FILE:-/run/secrets/turn_key}"

for pair in \
  "TURN_PORT:$TURN_PORT" \
  "TURN_TLS_PORT:$TURN_TLS_PORT" \
  "TURN_MIN_PORT:$TURN_MIN_PORT" \
  "TURN_MAX_PORT:$TURN_MAX_PORT" \
  "TURN_TOTAL_QUOTA:$TURN_TOTAL_QUOTA" \
  "TURN_USER_QUOTA:$TURN_USER_QUOTA" \
  "TURN_MAX_BPS:$TURN_MAX_BPS"; do
  name="${pair%%:*}"
  val="${pair#*:}"
  is_uint "$val" || fail "$name must be a positive integer"
done

[ "$TURN_PORT" -ge 1 ] && [ "$TURN_PORT" -le 65535 ] || fail "TURN_PORT out of range"
[ "$TURN_TLS_PORT" -ge 1 ] && [ "$TURN_TLS_PORT" -le 65535 ] || fail "TURN_TLS_PORT out of range"
[ "$TURN_MIN_PORT" -ge 1024 ] && [ "$TURN_MAX_PORT" -le 65535 ] && [ "$TURN_MIN_PORT" -le "$TURN_MAX_PORT" ] || fail "Invalid TURN relay port range"

case "$TURN_TLS" in
  1|true|yes) TURN_TLS_ON=1 ;;
  0|false|no) TURN_TLS_ON=0 ;;
  *) fail "TURN_TLS must be 1 or 0" ;;
esac

if [ "$TURN_TLS_ON" = "1" ]; then
  [ -r "$TURN_CERT_FILE" ] || fail "TURN_CERT_FILE is missing or unreadable ($TURN_CERT_FILE)"
  [ -r "$TURN_KEY_FILE" ] || fail "TURN_KEY_FILE is missing or unreadable ($TURN_KEY_FILE)"
fi

if [ -n "$TURN_EXTERNAL_IP" ]; then
  ! has_whitespace "$TURN_EXTERNAL_IP" || fail "TURN_EXTERNAL_IP must not contain whitespace"
  ! has_placeholder "$TURN_EXTERNAL_IP" || fail "TURN_EXTERNAL_IP contains a placeholder value"
fi

case "$TURN_ALLOW_LOOPBACK_PEERS" in
  1|true|yes) LOOPBACK_ON=1 ;;
  0|false|no) LOOPBACK_ON=0 ;;
  *) fail "TURN_ALLOW_LOOPBACK_PEERS must be 1 or 0" ;;
esac

case "$TURN_LOG_MODE" in
  none|stdout) ;;
  *) fail "TURN_LOG_MODE must be none or stdout" ;;
esac

CONF="${TURN_CONF_PATH:-/tmp/turnserver.conf}"

{
  printf 'listening-port=%s\n' "$TURN_PORT"
  printf 'listening-ip=%s\n' "$TURN_LISTENING_IP"
  printf 'min-port=%s\n' "$TURN_MIN_PORT"
  printf 'max-port=%s\n' "$TURN_MAX_PORT"
  printf 'realm=%s\n' "$TURN_REALM"
  printf 'use-auth-secret\n'
  printf 'static-auth-secret=%s\n' "$TURN_SECRET"
  printf 'fingerprint\n'
  printf 'stale-nonce=600\n'
  printf 'total-quota=%s\n' "$TURN_TOTAL_QUOTA"
  printf 'user-quota=%s\n' "$TURN_USER_QUOTA"
  printf 'max-bps=%s\n' "$TURN_MAX_BPS"
  printf 'no-multicast-peers\n'
  printf 'no-dynamic-ip-list\n'
  printf 'no-dynamic-realms\n'
  printf 'no-auth-pings\n'
  printf 'unauthorized-ratelimit=enforce\n'
  printf 'pidfile=/tmp/turnserver.pid\n'

  if [ -n "$TURN_EXTERNAL_IP" ]; then
    printf 'external-ip=%s\n' "$TURN_EXTERNAL_IP"
  fi

  if [ "$TURN_TLS_ON" = "1" ]; then
    printf 'tls-listening-port=%s\n' "$TURN_TLS_PORT"
    printf 'cert=%s\n' "$TURN_CERT_FILE"
    printf 'pkey=%s\n' "$TURN_KEY_FILE"
  else
    printf 'no-tls\n'
  fi

  # Block private, link-local, metadata, CGNAT, and documentation peer ranges (SSRF protection).
  printf 'denied-peer-ip=0.0.0.0-0.255.255.255\n'
  printf 'denied-peer-ip=10.0.0.0-10.255.255.255\n'
  printf 'denied-peer-ip=100.64.0.0-100.127.255.255\n'
  printf 'denied-peer-ip=169.254.0.0-169.254.255.255\n'
  printf 'denied-peer-ip=172.16.0.0-172.31.255.255\n'
  printf 'denied-peer-ip=192.0.0.0-192.0.0.255\n'
  printf 'denied-peer-ip=192.0.2.0-192.0.2.255\n'
  printf 'denied-peer-ip=192.168.0.0-192.168.255.255\n'
  printf 'denied-peer-ip=198.18.0.0-198.19.255.255\n'
  printf 'denied-peer-ip=198.51.100.0-198.51.100.255\n'
  printf 'denied-peer-ip=203.0.113.0-203.0.113.255\n'
  printf 'denied-peer-ip=240.0.0.0-255.255.255.255\n'
  printf 'denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff\n'
  printf 'denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff\n'

  if [ "$LOOPBACK_ON" = "1" ]; then
    printf 'allow-loopback-peers\n'
    printf "relay-ip=127.0.0.1\n"
  else
    printf 'denied-peer-ip=127.0.0.0-127.255.255.255\n'
    printf 'denied-peer-ip=::1\n'
  fi

  printf 'simple-log\n'
  if [ "$TURN_LOG_MODE" = "none" ]; then
    printf 'log-file=/dev/null\n'
    printf 'no-stdout-log\n'
  else
    printf 'log-file=stdout\n'
  fi
} > "$CONF"

if [ "${TURN_DRY_RUN:-0}" = "1" ]; then
  printf 'generated %s\n' "$CONF"
  exit 0
fi

exec turnserver -c "$CONF"
