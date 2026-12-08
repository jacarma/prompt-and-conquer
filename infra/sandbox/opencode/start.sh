#!/bin/sh
# The agent: one OpenCode for every world at once (one instance per folder).
# The bridge writes, in /ctl (read-only here):
#   worlds   every world's id: each gets its repo and a clone per drone
#   drones   how many drones each world has
#   world    the world being looked at: the one the port serves
#
#   /repo/w/<world>       the world's repo (bare, main), what the game reads
#   /repo/current         → w/<world> looked at, for the port
#   /workspace/<world>    the first drone's clone of it, where it works
#   /workspace/<world>--dron-N   the other drones' clones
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

setup() {
  repo=/repo/w/$1
  if ! git --git-dir="$repo" rev-parse --git-dir >/dev/null 2>&1; then
    mkdir -p "$repo"
    git init -q --bare -b main "$repo"
  fi
  # Copying to GitHub is the bridge's job now (the GitHub port): no hook, no token here.
  rm -f "$repo/hooks/post-receive"
  ws=/workspace/$1
  if [ ! -d "$ws/.git" ]; then
    git clone -q "$repo" "$ws" 2>/dev/null || { mkdir -p "$ws"; git -C "$ws" init -q -b main; }
    git -C "$ws" remote get-url origin >/dev/null 2>&1 || git -C "$ws" remote add origin "$repo"
  fi
  # Each drone signs its commits: the game tells whose work is whose.
  git -C "$ws" config user.name dron-1
  git -C "$ws" config user.email dron-1@pac.local
}

# The port serves the world looked at (swapped in one step).
point() {
  [ "$(readlink /repo/current 2>/dev/null)" = "w/$1" ] && return
  ln -sfn "w/$1" /repo/.current
  mv -Tf /repo/.current /repo/current
}

# Every world's id the bridge wrote (only what it would write: they become paths).
all() {
  cat /ctl/worlds 2>/dev/null | grep -E '^mundo-[0-9]{1,4}$' || true
}

# A clone for each drone beyond the first, as many as the bridge asks for.
drones() {
  n=$(cat /ctl/drones 2>/dev/null | tr -cd '0-9')
  k=2
  while [ "$k" -le "${n:-1}" ] && [ "$k" -le 4 ]; do
    ws="/workspace/$1--dron-$k"
    if [ ! -d "$ws/.git" ]; then
      git clone -q "/repo/w/$1" "$ws" 2>/dev/null || { mkdir -p "$ws"; git -C "$ws" init -q -b main; git -C "$ws" remote add origin "/repo/w/$1"; }
      echo "[pac] Clon para dron-$k"
    fi
    git -C "$ws" config user.name "dron-$k"
    git -C "$ws" config user.email "dron-$k@pac.local"
    k=$((k + 1))
  done
}

pid=
trap '[ -n "$pid" ] && kill "$pid" 2>/dev/null; exit 0' TERM INT
# OpenCode from an empty folder: every world is reached by its own folder (?directory=).
mkdir -p /tmp/pac-home
seen=
while :; do
  # Repos and clones only when the worlds or the drones change.
  now="$(all) $(world) / $(cat /ctl/drones 2>/dev/null)"
  if [ "$now" != "$seen" ]; then
    for w in $(all) $(world); do setup "$w"; drones "$w"; done
    seen=$now
  fi
  point "$(world)"
  if [ -z "$pid" ] || ! kill -0 "$pid" 2>/dev/null; then
    echo "[pac] Agente para todos los mundos"
    (cd /tmp/pac-home && exec opencode serve --hostname 0.0.0.0 --port 4096) &
    pid=$!
  fi
  sleep 2
done
