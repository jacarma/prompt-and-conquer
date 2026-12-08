#!/bin/sh
# Probes the sandbox from a throwaway container on pac-agents, as an agent would.
# Run with the stack up, from infra/sandbox: ./scripts/check-isolation.sh [lan-ip-to-probe]
set -u

LAN_IP="${1:-192.168.1.1}"
IMAGE="curlimages/curl:latest"
PROXY="http://proxy:3128"
failures=0

probe() {
  docker run --rm --network pac-agents --entrypoint sh "$IMAGE" -c "$1" >/dev/null 2>&1
}

expect_ok() {
  if probe "$2"; then echo "ok    $1"; else echo "FALLO $1"; failures=$((failures + 1)); fi
}

expect_blocked() {
  if probe "$2"; then echo "FALLO $1"; failures=$((failures + 1)); else echo "ok    $1"; fi
}

expect_ok      "proxy -> models.opencode.ai" "curl -sS -m 10 -o /dev/null -x $PROXY https://models.opencode.ai/"
# The signed-in providers' domains (start.sh --provider) are open; the others, closed.
for d in $(cat squid/allowlist.active.txt 2>/dev/null); do
  expect_ok    "proxy -> $d (proveedor con sesión)" "curl -sS -m 10 -o /dev/null -x $PROXY https://$d/"
done
for d in api.anthropic.com api.openai.com openrouter.ai api.deepseek.com; do
  grep -qx "$d" squid/allowlist.active.txt 2>/dev/null || expect_blocked "proxy -> $d (sin sesión)" "curl -sS -m 10 -o /dev/null -x $PROXY https://$d/"
done
expect_ok      "OpenCode responde (y pide contraseña)" "test \"\$(curl -sS -m 10 -o /dev/null -w '%{http_code}' http://opencode:4096/config)\" = 401"
expect_blocked "salida directa a internet"  "curl -sS -m 5 -o /dev/null https://example.com/"
expect_blocked "proxy -> dominio fuera de la lista" "curl -sS -m 10 -o /dev/null -x $PROXY https://example.com/"
expect_blocked "proxy -> GitHub (solo el bridge)" "curl -sS -m 10 -o /dev/null -x $PROXY https://github.com/"
expect_blocked "proxy -> HTTP sin cifrar"   "curl -fsS -m 10 -o /dev/null -x $PROXY http://api.anthropic.com/"
expect_blocked "proxy -> IP privada $LAN_IP" "curl -sS -m 10 -o /dev/null -x $PROXY https://$LAN_IP/"
expect_blocked "directo a la LAN $LAN_IP"   "curl -sS -m 5 -o /dev/null http://$LAN_IP/"
expect_blocked "directo al Mac (host.docker.internal)" "curl -sS -m 5 -o /dev/null http://host.docker.internal:8080/"
expect_blocked "puerto de administración de Caddy" "curl -sS -m 5 -o /dev/null http://edge:2019/config/"
# The bridge is on pac-agents only as a client: its API listens on pac-control.
expect_blocked "API del bridge (por su nombre)" "curl -sS -m 5 -o /dev/null http://bridge:8080/backend.json"
expect_blocked "API del bridge (por su IP de control)" "curl -sS -m 5 -o /dev/null http://172.31.0.10:8080/backend.json"
expect_blocked "el juego a través de Caddy" "curl -sS -m 5 -o /dev/null http://edge:8080/backend.json"

# The port's network: the preview's code (written by the agent) shares it with
# Caddy. Through Caddy it only finds locked doors: the game without the token,
# the port without the cookie.
probe_port() {
  docker run --rm --network pac-port --entrypoint sh "$IMAGE" -c "$1" >/dev/null 2>&1
}
# 421: a name the game doesn't know; 401: no token. Either way, locked.
if probe_port "curl -sS -m 5 -o /dev/null -w '%{http_code}' http://edge:8080/events | grep -qE '^(401|421)\$' && curl -sS -m 5 -o /dev/null -w '%{http_code}' -H 'Host: 127.0.0.1' http://edge:8080/events | grep -q '^401\$'"; then echo "ok    desde el puerto, el juego pide token"; else echo "FALLO desde el puerto, el juego no pide token"; failures=$((failures + 1)); fi
if probe_port "curl -sS -m 5 -o /dev/null -w '%{http_code}' -H 'Host: 127.0.0.1:8081' http://edge:8081/ | grep -q '^401\$'"; then echo "ok    desde el puerto, el puerto pide pase"; else echo "FALLO desde el puerto, el puerto no pide pase"; failures=$((failures + 1)); fi
if probe_port "curl -sS -m 5 -o /dev/null http://172.31.0.10:8080/backend.json"; then echo "FALLO desde el puerto se llega al bridge"; failures=$((failures + 1)); else echo "ok    desde el puerto no se llega al bridge"; fi

# DNS from the internal network is a possible exfiltration channel. Recent
# Docker versions do not forward external lookups from internal networks.
if probe "nslookup example.com"; then
  echo "AVISO resolución DNS externa desde pac-agents (canal de exfiltración posible)"
else
  echo "ok    sin DNS externo"
fi

if [ "$failures" -gt 0 ]; then
  echo "$failures comprobaciones fallidas"
  exit 1
fi
