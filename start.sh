#!/bin/sh
# Prompt & Conquer: starts the game (the first time, sets it up) and opens it.
#
#   ./start.sh            start, and open the game here, already paired
#   ./start.sh --phone    also open to your home Wi-Fi, with a QR for the phone
#   ./start.sh --local    only this computer again
#
# Needs Docker. Everything runs in containers; the model key is given in the game.
set -e
cd "$(dirname "$0")/infra/sandbox"

case "${LC_ALL:-${LANG:-}}" in es*) es=1 ;; *) es= ;; esac
say() { if [ -n "$es" ]; then printf '%s\n' "$1"; else printf '%s\n' "$2"; fi; }

if ! docker compose version >/dev/null 2>&1; then
  say "Hace falta Docker (Docker Desktop en macOS) con «docker compose». Instálalo y vuelve a probar." \
      "Docker is needed (Docker Desktop on macOS) with «docker compose». Install it and try again."
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  say "Docker no está en marcha: ábrelo y vuelve a probar." "Docker isn't running: start it and try again."
  exit 1
fi

# First time: the settings file, with the password the bridge uses to talk to the agent.
first=
if [ ! -f .env ]; then
  first=1
  cp .env.example .env
  pw=$(openssl rand -hex 24 2>/dev/null || head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
  sed -i.bak "s/^OPENCODE_SERVER_PASSWORD=.*/OPENCODE_SERVER_PASSWORD=$pw/" .env && rm -f .env.bak
fi

set_bind() { sed -i.bak "s/^PAC_BIND=.*/PAC_BIND=$1/" .env && rm -f .env.bak; }
case "${1:-}" in
  --phone) set_bind 0.0.0.0 ;;
  --local) set_bind 127.0.0.1 ;;
  "")
    if [ -n "$first" ] && [ -t 0 ]; then
      say "¿Quieres jugar también desde el móvil, en tu Wi-Fi de casa? (sin cifrar: solo en una red que sea tuya) [s/N]" \
          "Do you also want to play from your phone, on your home Wi-Fi? (unencrypted: only on a network of your own) [y/N]"
      read -r a
      case "$a" in [sSyY]*) set_bind 0.0.0.0 ;; esac
    fi ;;
  *) say "Uso: ./start.sh [--phone | --local]" "Usage: ./start.sh [--phone | --local]"; exit 1 ;;
esac

say "Arrancando (la primera vez tarda unos minutos)…" "Starting (the first time takes a few minutes)…"
docker compose up -d --build

# Until the game answers.
i=0
until curl -fs -o /dev/null http://127.0.0.1:8080/backend.json; do
  i=$((i + 1))
  if [ "$i" -gt 150 ]; then
    say "El juego no contesta. Mira «docker compose logs bridge» en infra/sandbox." "The game doesn't answer. See «docker compose logs bridge» in infra/sandbox."
    exit 1
  fi
  sleep 2
done

pair() { docker compose exec -T bridge node --experimental-strip-types packages/bridge/scripts/pair.ts "$@" 2>/dev/null; }

# On this computer: open it, already paired.
link=$(pair http://localhost:8080/ --link | tail -1)
say "" ""
say "El juego, en este ordenador:" "The game, on this computer:"
printf '  %s\n' "$link"
if command -v open >/dev/null 2>&1; then open "$link"; elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$link" >/dev/null 2>&1 || true; fi

# On the phone, if the game is open to the Wi-Fi: a QR with this computer's address.
if grep -q '^PAC_BIND=0.0.0.0' .env; then
  ip=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')
  if [ -n "$ip" ]; then
    say "" ""
    say "En el móvil (misma Wi-Fi): escanea el QR. Quien lo vea puede jugar: enséñaselo solo a tu móvil." \
        "On the phone (same Wi-Fi): scan the QR. Whoever sees it can play: show it only to your phone."
    pair "http://$ip:8080/" | grep -v '^Ojo:'
  fi
else
  say "" ""
  say "Para jugar también desde el móvil: ./start.sh --phone" "To play from your phone too: ./start.sh --phone"
fi
