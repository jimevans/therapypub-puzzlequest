#!/bin/sh
# Updates the app to a version, or restarts it on the one it's on:
#
#   ./update.sh 1.5.0      run release 1.5.0
#   ./update.sh            fetch the current version again (as for "main")
#
# It records the version in .env, downloads that image, replaces the app's
# container, and waits until the new one says it's healthy. To go back, run
# it with the previous version.
set -eu
cd "$(dirname "$0")"

if [ $# -gt 1 ]; then
  echo "Usage: $0 [VERSION]" >&2
  exit 2
fi
if [ $# -eq 1 ]; then
  sed -i.bak "s/^QUEST_OFFSCREEN_VERSION=.*/QUEST_OFFSCREEN_VERSION=$1/" .env
  rm -f .env.bak
fi
version=$(sed -n 's/^QUEST_OFFSCREEN_VERSION=//p' .env)
echo "Updating to $version"

docker compose pull app
docker compose up -d

# Healthy once it reaches the database (see /healthz); up to two minutes.
container=$(docker compose ps -q app)
for _ in $(seq 1 60); do
  status=$(docker inspect -f '{{.State.Health.Status}}' "$container")
  if [ "$status" = healthy ]; then
    echo "Running $version:"
    docker compose logs app 2>&1 | grep '"starting"' | tail -n 1
    exit 0
  fi
  sleep 2
done
echo "$version isn't healthy after two minutes. Its log:" >&2
docker compose logs --tail 50 app >&2
exit 1
