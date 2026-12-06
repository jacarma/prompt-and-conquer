#!/bin/sh
# First start: an empty project repo (main) and the agent's clone of it.
set -e
if ! git --git-dir=/repo rev-parse --git-dir >/dev/null 2>&1; then
  git init -q --bare -b main /repo
fi
if [ ! -d /workspace/.git ]; then
  git clone -q /repo /workspace 2>/dev/null || git -C /workspace init -q -b main
  git -C /workspace remote get-url origin >/dev/null 2>&1 || git -C /workspace remote add origin /repo
fi
exec opencode serve --hostname 0.0.0.0 --port 4096
