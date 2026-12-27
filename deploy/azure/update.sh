#!/bin/bash
# Puts the newest version of the branch online. A timer runs it every ten minutes (setup.sh).
# The old version keeps running until the new one has been built.
set -euo pipefail

main() {
  local home=/opt/ride2geda
  cd "$home/code"
  exec 9> "$home/update.lock"
  flock -n 9 || { echo 'An update is already running'; exit 0; }

  local branch new
  branch=$(git rev-parse --abbrev-ref HEAD)
  git fetch -q origin "$branch"
  new=$(git rev-parse FETCH_HEAD)
  [ "$new" = "$(cat "$home/online" 2> /dev/null || true)" ] && exit 0
  # A version that failed is tried again after an hour, not every ten minutes.
  if [ "$new" = "$(cat "$home/failed" 2> /dev/null || true)" ] && [ -n "$(find "$home/failed" -mmin -60)" ]; then exit 0; fi

  echo "Building $new"
  echo "$new" > "$home/failed"
  git reset -q --hard "$new"
  local compose=(docker compose --env-file "$home/settings.env" -f deploy/compose.yml)
  # One at a time, to fit the memory of a small server.
  for part in api admin web; do "${compose[@]}" build "$part"; done
  "${compose[@]}" up -d --wait --wait-timeout 300 --remove-orphans
  # A change to this file alone does not restart anything.
  "${compose[@]}" exec -T web caddy reload --config /etc/caddy/Caddyfile
  echo "$new" > "$home/online"
  rm "$home/failed"
  docker image prune -f > /dev/null
  docker builder prune -f --keep-storage 5GB > /dev/null
  echo "Online: $new"
}

# Read whole before it runs, because the update may replace this file.
main "$@"; exit
