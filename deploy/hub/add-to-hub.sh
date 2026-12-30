#!/usr/bin/env bash
# One-time setup: adds Another RTS to the hub droplet (shared with the other online games).
# Run it on the droplet as the deploy user (docs/deploy.md, droplet step 3):
#
#   bash add-to-hub.sh
#
# It adds the another-rts service to /opt/hub/docker-compose.yml and a another-rts.marz.gg block to
# /opt/hub/Caddyfile, checks both, and reloads Caddy. Safe to run twice. If a check fails, both
# files are put back exactly as they were, so the other games are never left with a broken setup.
# Afterwards, copy the same two changes into the hub repo (MarcialPimentel/hub), the master copy of the server's files.
set -euo pipefail
cd "${HUB_DIR:-/opt/hub}"   # HUB_DIR is only for rehearsing on a copy

stamp=$(date -u +%Y%m%d-%H%M%S)
compose_backup="docker-compose.yml.before-another-rts-$stamp"
caddy_backup="Caddyfile.before-another-rts-$stamp"
cp docker-compose.yml "$compose_backup"
cp Caddyfile "$caddy_backup"
# `cat >` instead of `mv`: Caddy sees the Caddyfile through a file mount, which follows the
# original file, so it must be rewritten in place.
restore() {
  cat "$compose_backup" > docker-compose.yml
  cat "$caddy_backup" > Caddyfile
  echo "Put both files back as they were (copies: $compose_backup, $caddy_backup)."
}

echo "==> 1/3 docker-compose.yml"
if grep -q '^  another-rts:' docker-compose.yml; then
  echo "Already has the another-rts service."
else
  grep -q '^volumes:' docker-compose.yml || { echo "ERROR: no top-level 'volumes:' line to insert before."; restore; exit 1; }
  service=$(cat <<'SERVICE'
  # Another RTS (repo: another-rts, deploy/hub/add-to-hub.sh). Only the match server, on port 8080
  # inside Docker; the game page is on SiteGround (marz.gg/games/rts). Caddy is the only way in.
  # Matches live in memory, so a restart (each deploy) ends any match in progress.
  another-rts:
    image: ghcr.io/marcialpimentel/another-rts:latest
    restart: unless-stopped
    environment:
      PORT: "8080"
      # Only the game's own page may open a connection.
      ALLOWED_ORIGINS: https://marz.gg,https://www.marz.gg
      MAX_ROOMS: "2"
    stop_grace_period: 5s
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://localhost:8080/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 10s
    mem_limit: 256m
    cpus: 0.5
LOGGING_LINES

SERVICE
)
  # Use the hub's shared log settings when the file has them (x-logging), else the same values inline.
  if grep -q '^x-logging: &logging' docker-compose.yml; then
    logging='    logging: *logging'
  else
    logging=$'    logging:\n      driver: json-file\n      options: { max-size: "10m", max-file: "3" }'
  fi
  service=${service/LOGGING_LINES/$logging}
  tmp=$(mktemp)
  SERVICE_TEXT="$service" awk '/^volumes:/ && !done { print ENVIRON["SERVICE_TEXT"]; print ""; done=1 } { print }' docker-compose.yml > "$tmp"
  cat "$tmp" > docker-compose.yml
  rm -f "$tmp"
  echo "Added the another-rts service."
fi
if ! docker compose config -q; then
  echo "ERROR: docker-compose.yml doesn't check out."
  restore
  exit 1
fi

echo "==> 2/3 Caddyfile"
if grep -q '^another-rts.marz.gg' Caddyfile; then
  echo "Already has another-rts.marz.gg."
else
  cat >> Caddyfile <<'CADDY'

# Another RTS (repo: another-rts). Only the match server; the game page is on marz.gg.
another-rts.marz.gg {
	reverse_proxy another-rts:8080
}
CADDY
  echo "Added another-rts.marz.gg."
fi
if ! docker compose exec -T caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile > /dev/null 2>&1; then
  echo "ERROR: Caddy says the Caddyfile is invalid:"
  docker compose exec -T caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1 | tail -5 || true
  restore
  exit 1
fi

echo "==> 3/3 Reloading Caddy (no downtime for the other games)"
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile

echo
echo "Done. another-rts.marz.gg currently points at: $(getent hosts another-rts.marz.gg | awk '{print $1}' || true)"
echo "(It should be this droplet's IP. If it's blank, add the DNS record: docs/deploy.md, droplet step 1.)"
echo "The game itself starts on the first deploy (merge to main, or Actions -> Deploy server -> Run workflow)."
