#!/bin/sh
# Prompt & Conquer: starts the game (the first time, sets it up) and opens it.
#
#   ./start.sh            start, and open the game here, already paired
#   ./start.sh --phone    also open to your home Wi-Fi, with a QR for the phone
#   ./start.sh --local    only this computer again
#   ./start.sh --tailscale   also away from home, with HTTPS, through Tailscale
#   ./start.sh --no-tailscale   Tailscale off again
#   ./start.sh --provider sign in to model providers (keys or subscriptions)
#
# Needs Docker. Everything runs in containers.
set -e
cd "$(dirname "$0")/infra/sandbox"

# The computer's language: Spanish if it says so, English otherwise. In WSL,
# Windows' own (Linux there usually has none, C.UTF-8).
case "${LC_ALL:-${LANG:-}}" in es*) es=1 ;; *) es= ;; esac
if [ -z "$es" ] && grep -qi microsoft /proc/version 2>/dev/null; then
  case "$(powershell.exe -NoProfile -Command '(Get-Culture).Name' 2>/dev/null | tr -d '\r')" in es*) es=1 ;; esac
fi
say() { if [ -n "$es" ]; then printf '%s\n' "$1"; else printf '%s\n' "$2"; fi; }

if ! docker compose version >/dev/null 2>&1; then
  say "Hace falta Docker (Docker Desktop en macOS y en Windows, con WSL) con «docker compose». Instálalo y vuelve a probar." \
      "Docker is needed (Docker Desktop on macOS, and on Windows with WSL) with «docker compose». Install it and try again."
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
  # The game starts in this computer's language (⚙ changes it).
  if [ -n "$es" ]; then sed -i.bak "s/^PAC_LANG=.*/PAC_LANG=es/" .env; else sed -i.bak "s/^PAC_LANG=.*/PAC_LANG=en/" .env; fi
  rm -f .env.bak
fi

set_env() {
  if grep -q "^$1=" .env; then sed -i.bak "s|^$1=.*|$1=$2|" .env && rm -f .env.bak; else printf '%s=%s\n' "$1" "$2" >> .env; fi
}
set_bind() { set_env PAC_BIND "$1"; }

# --- Model providers -------------------------------------------------------
# Signing in runs in its own container (`signin`), straight to the internet,
# with the agent stopped. Then only the signed-in providers' domains go to the
# proxy (squid/allowlist.active.txt, from providers.tsv), and the agent starts.
touch squid/allowlist.active.txt
signed_in() {
  docker compose run --rm -T --entrypoint node signin -e \
    'try { console.log(Object.keys(require("/home/node/.local/share/opencode/auth.json")).join(" ")) } catch { console.log("") }' </dev/null 2>/dev/null | tail -1
}
rows() { grep -v '^#' providers.tsv | grep -v '^[[:space:]]*$'; }
write_allowlist() {
  # Rewritten in place: the proxy has this very file mounted (a new one wouldn't reach it).
  for id in $1; do
    rows | awk -F '\t' -v id="$id" '$1 == id { n = split($5, d, " "); for (i = 1; i <= n; i++) print d[i] }'
  done | sort -u > squid/.allowlist.new
  cat squid/.allowlist.new > squid/allowlist.active.txt
  rm -f squid/.allowlist.new
}
# Does the provider answer? A one-line question through OpenCode itself (keys
# and subscriptions alike), from an empty folder in the sign-in container: no
# project to touch. (Turning tools or permissions off makes `opencode run`
# hang.) If it doesn't answer, it is signed out, so it doesn't count.
check() {
  model=$(docker compose run --rm -T signin models "$1" </dev/null 2>/dev/null | sed 's/\x1b\[[0-9;]*m//g' | tr -d '\r' | grep "^$1/" | head -1)
  if [ -z "$model" ]; then
    say "  ✗ $1: no tiene modelos." "  ✗ $1: no models."
    return 1
  fi
  say "  Probando ${model}…" "  Trying ${model}…"
  out=$(docker compose run --rm -T --entrypoint sh signin \
    -c "cd /tmp && timeout 90 opencode run --print-logs --log-level INFO -m '$model' 'Responde solo: OK' 2>&1; echo \"exit=\$?\"" </dev/null 2>/dev/null | sed 's/\x1b\[[0-9;]*m//g')
  code=$(printf '%s\n' "$out" | sed -n 's/^exit=//p' | tail -1)
  # OpenCode can print an error and still exit 0.
  if [ "$code" = 0 ] && printf '%s\n' "$out" | grep -q '^Error:'; then code=1; fi
  if [ "$code" = 0 ]; then
    say "  ✓ $1 funciona." "  ✓ $1 works."
    return 0
  fi
  # What OpenCode was doing last (its log, with anything key-like masked).
  last=$(printf '%s\n' "$out" | grep 'level=' | tail -1 | sed -E 's/.*message=//; s/(sk-|key[=: ]+)[A-Za-z0-9_-]{6,}/\1…/g' | cut -c1-200)
  if [ "$code" = 124 ]; then
    # Not an answer either way: the session stays, and the game will say if it fails.
    say "  ? $1 no contestó en minuto y medio: no se pudo comprobar. Se queda con sesión." "  ? $1 didn't answer within a minute and a half: couldn't check it. It stays signed in."
    say "    Lo último de OpenCode: $last" "    OpenCode's last line: $last"
    return 0
  fi
  why=$(printf '%s\n' "$out" | grep -iE 'error' | grep -v 'level=INFO' | tail -1 | sed -E 's/.*error[.a-z]*=//' | cut -c1-200)
  say "  ✗ $1 no funciona: ${why:-$last}" "  ✗ $1 doesn't work: ${why:-$last}"
  docker compose run --rm -T signin auth logout "$1" </dev/null >/dev/null 2>&1 || true
  return 1
}

sign_in() {
  docker compose stop opencode >/dev/null 2>&1 || true
  free=
  while :; do
    now=$(signed_in)
    extra_es=; extra_en=
    if [ -n "$free" ]; then extra_es=" (y los gratis de OpenCode)"; extra_en=" (and OpenCode's free ones)"; fi
    say "" ""
    say "Proveedores con sesión: ${now:-ninguno}$extra_es" "Signed-in providers: ${now:-none}$extra_en"
    say "Elige uno para iniciar sesión (o volver a probarlo), o 0 para terminar:" "Pick one to sign in (or try it again), or 0 to finish:"
    # awk, not `read`: a tab-separated row with an empty column would shift the rest.
    rows | awk -F '\t' -v col="$([ -n "$es" ] && echo 3 || echo 4)" '{ printf "  %2d) %s\n", NR, $col }'
    say "   g) Modelos gratis de OpenCode, sin cuenta (mira sus condiciones en opencode.ai)" "   f) OpenCode's free models, no account (see their terms at opencode.ai)"
    say "   0) Ya está" "   0) Done"
    printf '> '
    read -r pick
    case "$pick" in
      0|"") break ;;
      g|G|f|F) free=1 ;;
      *[!0-9]*) ;;
      *)
        line=$(rows | sed -n "${pick}p")
        if [ -n "$line" ]; then
          id=$(printf '%s' "$line" | cut -f1)
          method=$(printf '%s' "$line" | cut -f2)
          if [ -n "$method" ]; then docker compose run --rm signin auth login -p "$id" -m "$method" || true
          else docker compose run --rm signin auth login -p "$id" || true; fi
          case " $(signed_in) " in
            *" $id "*) check "$id" || say "  Vuelve a probar (quizá la clave estaba mal copiada) o elige otro." "  Try again (maybe the key was copied wrong) or pick another." ;;
            *) say "  No se inició la sesión." "  The sign-in didn't complete." ;;
          esac
        fi ;;
    esac
  done
  providers=$(signed_in)
  if [ -n "$free" ]; then providers="$providers opencode"; fi
  providers=$(printf '%s' "$providers" | tr ' ' '\n' | grep -v '^$' | sort -u | tr '\n' ' ' | sed 's/ $//')
  set_env PAC_PROVIDERS "\"$providers\""
  write_allowlist "$providers"
  if [ -z "$providers" ]; then
    say "Sin proveedor, el agente no puede trabajar. Vuelve con ./start.sh --provider." "Without a provider the agent can't work. Come back with ./start.sh --provider."
  fi
}

case "${1:-}" in
  --phone) set_bind 0.0.0.0 ;;
  --local) set_bind 127.0.0.1 ;;
  # Compose reads COMPOSE_PROFILES from .env: the tailscale container starts with the rest.
  --tailscale) set_env COMPOSE_PROFILES tailscale ;;
  --no-tailscale)
    set_env COMPOSE_PROFILES ""
    docker compose --profile tailscale rm -sf tailscale >/dev/null 2>&1 || true ;;
  --provider) want_sign_in=1 ;;
  "")
    if [ -n "$first" ] && [ -t 0 ]; then
      say "¿Quieres jugar también desde el móvil, en tu Wi-Fi de casa? (sin cifrar: solo en una red que sea tuya) [s/N]" \
          "Do you also want to play from your phone, on your home Wi-Fi? (unencrypted: only on a network of your own) [y/N]"
      read -r a
      case "$a" in [sSyY]*) set_bind 0.0.0.0 ;; esac
    fi ;;
  *) say "Uso: ./start.sh [--phone | --local | --tailscale | --no-tailscale | --provider]" "Usage: ./start.sh [--phone | --local | --tailscale | --no-tailscale | --provider]"; exit 1 ;;
esac

say "Preparando (la primera vez tarda unos minutos)…" "Getting ready (the first time takes a few minutes)…"
docker compose build -q
docker compose --profile signin build -q signin
# First time (or asked): sign in to a model provider.
if [ -n "${want_sign_in:-}" ] || { ! grep -q '^PAC_PROVIDERS="\{0,1\}[a-z]' .env && [ -t 0 ]; }; then
  sign_in
fi
# The active list may have changed: the proxy reads it again (or reads it on starting).
docker compose up -d
docker compose exec -T proxy squid -k reconfigure >/dev/null 2>&1 || true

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

# Windows: this runs inside WSL, and the browser and the Wi-Fi are Windows'.
wsl=
grep -qi microsoft /proc/version 2>/dev/null && wsl=1

pair() { docker compose exec -T bridge node --experimental-strip-types packages/bridge/scripts/pair.ts "$@" 2>/dev/null; }

# On this computer: open it, already paired.
link=$(pair http://localhost:8080/ --link | tail -1)
say "" ""
say "El juego, en este ordenador:" "The game, on this computer:"
printf '  %s\n' "$link"
if [ -n "$wsl" ]; then
  if command -v wslview >/dev/null 2>&1; then wslview "$link" >/dev/null 2>&1 || true
  else powershell.exe -NoProfile -Command "Start-Process '$link'" >/dev/null 2>&1 || true; fi
elif command -v open >/dev/null 2>&1; then open "$link"
elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$link" >/dev/null 2>&1 || true; fi

# On the phone, if the game is open to the Wi-Fi: a QR with this computer's address.
if grep -q '^PAC_BIND=0.0.0.0' .env; then
  if [ -n "$wsl" ]; then
    # Windows' own address on the Wi-Fi (WSL's is an internal one the phone can't reach).
    ip=$(powershell.exe -NoProfile -Command "(Get-NetIPConfiguration | Where-Object { \$_.IPv4DefaultGateway -ne \$null -and \$_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1).IPv4Address.IPAddress" 2>/dev/null | tr -d '\r' | head -1)
  else
    ip=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')
  fi
  if [ -n "$ip" ]; then
    say "" ""
    say "En el móvil (misma Wi-Fi): escanea el QR. Quien lo vea puede jugar: enséñaselo solo a tu móvil." \
        "On the phone (same Wi-Fi): scan the QR. Whoever sees it can play: show it only to your phone."
    pair "http://$ip:8080/" | grep -v '^Note:'
    if [ -n "$wsl" ]; then
      say "Si el móvil no carga: en Windows, la Wi-Fi tiene que ser una red «privada», y el firewall tiene que dejar pasar a Docker Desktop." \
          "If the phone doesn't load: on Windows, the Wi-Fi has to be a «private» network, and the firewall has to let Docker Desktop through."
    fi
  else
    say "No encuentro la dirección de este ordenador en la Wi-Fi: no hay QR para el móvil." \
        "Can't find this computer's address on the Wi-Fi: no QR for the phone."
  fi
elif ! grep -q '^COMPOSE_PROFILES=.*tailscale' .env; then
  say "" ""
  say "Para jugar también desde el móvil: ./start.sh --phone (en tu Wi-Fi) o ./start.sh --tailscale (también fuera de casa)." \
      "To play from your phone too: ./start.sh --phone (on your Wi-Fi) or ./start.sh --tailscale (away from home too)."
fi

# Away from home: the tailscale container. The first time it waits for a
# sign-in, which the game's settings offer as a button (the bridge reads the link).
if grep -q '^COMPOSE_PROFILES=.*tailscale' .env; then
  ts() { docker compose exec -T tailscale tailscale --socket=/run/tailscale/tailscaled.sock "$@" 2>/dev/null; }
  i=0; state=
  while [ "$i" -lt 15 ]; do
    state=$(ts status --json --peers=false | sed -n 's/.*"BackendState": "\([A-Za-z]*\)".*/\1/p' | head -1)
    case "$state" in Running|NeedsLogin|NeedsMachineAuth) break ;; esac
    i=$((i + 1)); sleep 2
  done
  say "" ""
  case "$state" in
    Running)
      host=$(ts status --json --peers=false | sed -n 's/.*"DNSName": "\([^"]*\)\.".*/\1/p' | head -1)
      # Pretty JSON, one value per line: squeezed first.
      if ts status --json --peers=false | tr -d ' \n' | grep -q "\"CertDomains\":\[[^]]*\"$host\""; then
        say "Fuera de casa (Tailscale): https://$host/. En el móvil, con Tailscale encendido, escanea el QR. Quien lo vea puede jugar: enséñaselo solo a tu móvil." \
            "Away from home (Tailscale): https://$host/. On the phone, with Tailscale on, scan the QR. Whoever sees it can play: show it only to your phone."
        pair "https://$host/" | grep -v '^Note:'
      else
        say "Tailscale está conectado como $host, pero falta HTTPS: en https://login.tailscale.com/admin/dns, «HTTPS Certificates» → Enable." \
            "Tailscale is connected as $host, but HTTPS is missing: at https://login.tailscale.com/admin/dns, «HTTPS Certificates» → Enable."
      fi ;;
    NeedsLogin|NeedsMachineAuth)
      url=$(ts status --json --peers=false | sed -n 's/.*"AuthURL": "\(https:\/\/login\.tailscale\.com\/[^"]*\)".*/\1/p' | head -1)
      say "Tailscale espera a que inicies sesión, con la misma cuenta que en el móvil: en el juego, ⚙ → «Conectar con Tailscale», o aquí:" \
          "Tailscale is waiting for you to sign in, with the same account as on your phone: in the game, ⚙ → «Connect with Tailscale», or here:"
      [ -n "$url" ] && printf '  %s\n' "$url"
      say "Después, ./start.sh --tailscale otra vez da el QR para el móvil." "Then ./start.sh --tailscale again gives the QR for the phone." ;;
    *)
      say "Tailscale no arranca: mira «docker compose logs tailscale» en infra/sandbox." "Tailscale isn't starting: see «docker compose logs tailscale» in infra/sandbox." ;;
  esac
fi
