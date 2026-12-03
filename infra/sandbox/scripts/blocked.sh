#!/bin/sh
# Destinations the proxy refused, most frequent first. Review before widening
# squid/allowlist.txt.
cd "$(dirname "$0")/.." || exit 1
docker compose exec -T proxy grep TCP_DENIED /var/log/squid/access.log \
  | awk '{print $7}' | sort | uniq -c | sort -rn
