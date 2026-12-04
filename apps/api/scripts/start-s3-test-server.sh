#!/bin/bash
# Starts an S3-compatible server for the S3 media store's tests: SeaweedFS
# (`weed`, from Homebrew's seaweedfs, or its GitHub release in CI), on this
# machine only, with one bucket and one access key. It keeps its files in
# .s3-test-server/ and runs in the background until
# scripts/stop-s3-test-server.sh.
#
# When it's ready, .s3-test-server/env holds what the tests read:
# PQ_TEST_S3_ENDPOINT, PQ_TEST_S3_BUCKET, PQ_TEST_S3_ACCESS_KEY_ID and
# PQ_TEST_S3_SECRET_ACCESS_KEY. Without them, the tests that need the server
# are skipped. Load them into the shell with
# `set -a; source .s3-test-server/env; set +a`.
#
# Settings (environment):
#   PQ_TEST_S3_PORT  the S3 port (default 8333)
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK="$ROOT/.s3-test-server"
PORT=${PQ_TEST_S3_PORT:-8333}
BUCKET=media-test
ACCESS_KEY=questoffscreen-test
SECRET_KEY=questoffscreen-test-secret

if ! command -v weed > /dev/null; then
  echo "SeaweedFS isn't installed: brew install seaweedfs" >&2
  exit 1
fi

if [[ -f "$WORK/server.pid" ]] && kill -0 "$(cat "$WORK/server.pid")" 2> /dev/null; then
  echo "An S3 test server is already running; stop it with scripts/stop-s3-test-server.sh" >&2
  exit 1
fi

rm -rf "$WORK"
mkdir -p "$WORK/data"

# One identity, so requests must be signed, as a real service's must.
cat > "$WORK/s3.json" << EOF
{
  "identities": [
    {
      "name": "tests",
      "credentials": [{ "accessKey": "$ACCESS_KEY", "secretKey": "$SECRET_KEY" }],
      "actions": ["Admin", "Read", "List", "Write"]
    }
  ]
}
EOF

weed mini -dir="$WORK/data" -ip=127.0.0.1 -ip.bind=127.0.0.1 \
  -s3.port="$PORT" -s3.config="$WORK/s3.json" -bucket="$BUCKET" \
  > "$WORK/server.log" 2>&1 &
echo $! > "$WORK/server.pid"

# Ready when the bucket answers: any HTTP status means the S3 port is up and
# the bucket made; signed requests are the tests' to make.
for _ in $(seq 1 60); do
  if ! kill -0 "$(cat "$WORK/server.pid")" 2> /dev/null; then
    echo "The S3 test server stopped; see $WORK/server.log" >&2
    exit 1
  fi
  status=$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:$PORT/$BUCKET" || true)
  if [[ $status != 000 ]]; then
    cat > "$WORK/env" << EOF
PQ_TEST_S3_ENDPOINT=http://127.0.0.1:$PORT
PQ_TEST_S3_BUCKET=$BUCKET
PQ_TEST_S3_ACCESS_KEY_ID=$ACCESS_KEY
PQ_TEST_S3_SECRET_ACCESS_KEY=$SECRET_KEY
EOF
    echo "S3 test server ready at http://127.0.0.1:$PORT; settings in $WORK/env"
    exit 0
  fi
  sleep 1
done
echo "The S3 test server didn't start within a minute; see $WORK/server.log" >&2
exit 1
