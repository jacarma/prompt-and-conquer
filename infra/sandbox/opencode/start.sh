#!/bin/sh
# The agent, in the world being played. The bridge writes the current world
# to /ctl/world (read-only here); when it changes, the agent restarts there.
#
#   /repo/w/<world>       the world's repo (bare, main), what the game reads
#   /repo/current         → w/<world>, for the port
#   /workspace/<world>    the agent's clone of it, where it works
set -e

world() {
  w=$(cat /ctl/world 2>/dev/null || true)
  # It becomes a path: only what the bridge would write.
  case "$w" in mundo-[0-9]*) ;; *) w=mundo-1 ;; esac
  echo "$w" | tr -cd 'a-z0-9-'
}

# Before worlds, the repo and the clone were the whole volumes: they become the first world.
if [ -f /repo/HEAD ]; then
  echo "[pac] Moviendo el proyecto de siempre a «mundo-1»"
  mkdir -p /repo/w/mundo-1
  find /repo -mindepth 1 -maxdepth 1 ! -name w -exec mv {} /repo/w/mundo-1/ \;
fi
if [ -d /workspace/.git ]; then
  mkdir -p /workspace/mundo-1
  find /workspace -mindepth 1 -maxdepth 1 ! -name mundo-1 -exec mv {} /workspace/mundo-1/ \;
  git -C /workspace/mundo-1 remote set-url origin /repo/w/mundo-1
fi

# Optional: the project's real home (GitHub, GitLab…). The world's repo stays
# the one the game reads; every push to its main is copied there, never forced.
if [ -n "${PAC_UPSTREAM_URL:-}" ]; then
  # The token is read from the environment when git asks: never written down.
  git config --global credential.helper '!f() { test "$1" = get || exit 0; echo username=x-access-token; echo "password=${PAC_UPSTREAM_TOKEN}"; }; f'
fi

setup() {
  repo=/repo/w/$1
  if ! git --git-dir="$repo" rev-parse --git-dir >/dev/null 2>&1; then
    mkdir -p "$repo"
    git init -q --bare -b main "$repo"
  fi
  if [ -n "${PAC_UPSTREAM_URL:-}" ] && [ "$1" = mundo-1 ]; then
    git --git-dir="$repo" config remote.upstream.url "$PAC_UPSTREAM_URL"
    # An empty project starts from what is there.
    if ! git --git-dir="$repo" rev-parse --verify -q refs/heads/main >/dev/null; then
      git --git-dir="$repo" fetch -q upstream main:main 2>/dev/null || echo "[pac] El repo de origen está vacío o no se puede leer: se empieza de cero."
    fi
    cp /usr/local/share/pac/post-receive "$repo/hooks/post-receive"
  else
    rm -f "$repo/hooks/post-receive"
  fi
  ws=/workspace/$1
  if [ ! -d "$ws/.git" ]; then
    git clone -q "$repo" "$ws" 2>/dev/null || { mkdir -p "$ws"; git -C "$ws" init -q -b main; }
    git -C "$ws" remote get-url origin >/dev/null 2>&1 || git -C "$ws" remote add origin "$repo"
  fi
  # The port follows the world too (swapped in one step).
  ln -sfn "w/$1" /repo/.current
  mv -Tf /repo/.current /repo/current
}

pid=
trap '[ -n "$pid" ] && kill "$pid" 2>/dev/null; exit 0' TERM INT
while :; do
  w=$(world)
  setup "$w"
  echo "[pac] Agente en el mundo «$w»"
  cd "/workspace/$w"
  opencode serve --hostname 0.0.0.0 --port 4096 &
  pid=$!
  while kill -0 "$pid" 2>/dev/null && [ "$(world)" = "$w" ]; do sleep 1; done
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  pid=
done
