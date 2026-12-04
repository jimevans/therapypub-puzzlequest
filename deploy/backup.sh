#!/bin/sh
# Backs up the database and puzzle media into ./backups, with the app's own
# backup command (apps/api/src/backup/cli.ts), keeping the newest 14 and one
# a week for 8 weeks. It says nothing when it works, so a cron job only
# reports failures:
#
#   0 4 * * * /opt/questoffscreen/deploy/backup.sh
#
# The database user can be one that only reads: put its connection string in
# backup.env beside this file, as PQ_MONGODB_URI=…; without it, the app's own
# is used.
set -eu
cd "$(dirname "$0")"

uri=""
if [ -f backup.env ]; then
  uri=$(sed -n 's/^PQ_MONGODB_URI=//p' backup.env)
fi

if [ -n "$uri" ]; then
  set -- -e "PQ_MONGODB_URI=$uri"
else
  set --
fi
docker compose --progress quiet run --rm --no-deps -T -v "$(pwd)/backups:/backups" "$@" \
  app node apps/api/dist/backup/cli.js backup --to /backups
