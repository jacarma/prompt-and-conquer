#!/bin/sh
# First start: the project repo (main), and the agent's clone of it.
set -e
if ! git --git-dir=/repo rev-parse --git-dir >/dev/null 2>&1; then
  git init -q --bare -b main /repo
fi

# Optional: the project's real home (GitHub, GitLab…). /repo stays the one the
# game reads; every push to its main is copied there, never forced.
if [ -n "${PAC_UPSTREAM_URL:-}" ]; then
  # The token is read from the environment when git asks: never written down.
  git config --global credential.helper '!f() { test "$1" = get || exit 0; echo username=x-access-token; echo "password=${PAC_UPSTREAM_TOKEN}"; }; f'
  git --git-dir=/repo config remote.upstream.url "$PAC_UPSTREAM_URL"
  # An empty project starts from what is there.
  if ! git --git-dir=/repo rev-parse --verify -q refs/heads/main >/dev/null; then
    git --git-dir=/repo fetch -q upstream main:main 2>/dev/null || echo "[pac] El repo de origen está vacío o no se puede leer: se empieza de cero."
  fi
  cp /usr/local/share/pac/post-receive /repo/hooks/post-receive
else
  rm -f /repo/hooks/post-receive
fi

if [ ! -d /workspace/.git ]; then
  git clone -q /repo /workspace 2>/dev/null || git -C /workspace init -q -b main
  git -C /workspace remote get-url origin >/dev/null 2>&1 || git -C /workspace remote add origin /repo
fi
exec opencode serve --hostname 0.0.0.0 --port 4096
