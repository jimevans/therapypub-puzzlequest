#!/bin/sh
# Sets up this folder to run Quest Offscreen with Docker Compose, once, on a
# new server. Run it from anywhere; it works beside itself. Running it again
# changes nothing that's already set up.
#
# It makes:
#   .env            from env.example: the version and host names; edit it
#   app.env         from app.env.example: the app's settings; edit it
#   seaweedfs.json  SeaweedFS's access keys, with a new random key for the
#                   app, which it also writes into app.env
#   media/          SeaweedFS's files
#   keys/           for the push notification key files
#   backups/        for backup.sh
set -eu
cd "$(dirname "$0")"
umask 077

if [ ! -f .env ]; then
  cp env.example .env
  echo "Made .env: set the version and host names in it."
fi
if [ ! -f app.env ]; then
  cp app.env.example app.env
  echo "Made app.env: fill in the app's settings in it."
fi

umask 022
# SeaweedFS takes ownership of its folder itself.
mkdir -p media
# The app runs as user 1000 (node) in its container: it reads the key files,
# and writes backups. Key files added later need the same owner.
mkdir -p keys backups
chmod 700 keys
if ! chown -R 1000:1000 keys backups 2> /dev/null; then
  echo "Run: sudo chown -R 1000:1000 $(pwd)/keys $(pwd)/backups"
fi
umask 077

if [ ! -f seaweedfs.json ]; then
  key=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
  secret=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
  # The app may read, list, write and delete in the bucket; anyone may read
  # a file, through Caddy, but not list, write or delete.
  cat > seaweedfs.json << EOF
{
  "identities": [
    {
      "name": "app",
      "credentials": [{ "accessKey": "$key", "secretKey": "$secret" }],
      "actions": ["Read:media", "List:media", "Write:media"]
    },
    { "name": "anonymous", "actions": ["Read:media"] }
  ]
}
EOF
  # SeaweedFS runs as its own user in its container, and must read it.
  chmod 644 seaweedfs.json
  sed -i.bak \
    -e "s/^PQ_MEDIA_S3_ACCESS_KEY_ID=.*/PQ_MEDIA_S3_ACCESS_KEY_ID=$key/" \
    -e "s/^PQ_MEDIA_S3_SECRET_ACCESS_KEY=.*/PQ_MEDIA_S3_SECRET_ACCESS_KEY=$secret/" \
    app.env
  rm -f app.env.bak
  echo "Made seaweedfs.json, with a new access key for the app in app.env."
fi
chmod 600 app.env .env

echo "Set up. Once .env and app.env are filled in: docker compose up -d"
