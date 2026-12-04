#!/bin/bash
# Stops the S3 test server scripts/start-s3-test-server.sh started, and
# removes its files.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK="$ROOT/.s3-test-server"

if [[ -f "$WORK/server.pid" ]]; then
  pid=$(cat "$WORK/server.pid")
  if kill "$pid" 2> /dev/null; then
    for _ in $(seq 1 20); do
      kill -0 "$pid" 2> /dev/null || break
      sleep 0.5
    done
  fi
fi
rm -rf "$WORK"
