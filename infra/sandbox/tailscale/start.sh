#!/bin/sh
# The game on your tailnet, with HTTPS: no auth key. The first time, `up`
# waits (as long as it takes) for someone to open its sign-in link; the
# bridge reads that link through the socket and the game shows it as a
# button. Then Serve publishes Caddy's two doors, inside the tailnet only
# (never Funnel). The state volume keeps the sign-in across restarts.
set -u
sock=/run/tailscale/tailscaled.sock
ts() { tailscale --socket="$sock" "$@"; }

tailscaled --tun=userspace-networking --statedir=/var/lib/tailscale --socket="$sock" &
daemon=$!
trap 'kill $daemon 2>/dev/null; wait $daemon; exit 0' TERM INT
until ts version >/dev/null 2>&1 && [ -S "$sock" ]; do sleep 0.5; done
# Anyone may read the status (the bridge, unprivileged and read-only); only root here can change it.
chmod 0666 "$sock"

# No --timeout: it waits for the sign-in. Same flags every time, or a restart would refuse them.
until ts up --hostname="${TS_HOSTNAME:-pac}" --accept-dns=false; do sleep 5; done

# The game goes to Caddy's :8090, its Tailscale-only door (identity headers
# trusted there), the port to :8081.
# Serve needs HTTPS certificates on in the tailnet (DNS page of the admin
# panel). Until then it can't be set: try again, quietly, every 30 s.
until ts serve --bg --yes --https=443 http://edge:8090 >/dev/null 2>&1 \
  && ts serve --bg --yes --https=8443 http://edge:8081 >/dev/null 2>&1; do
  sleep 30
done
ts serve status
wait $daemon
