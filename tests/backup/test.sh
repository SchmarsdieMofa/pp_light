#!/bin/sh
# Run exclusively in a disposable postgres container without host data volumes.
set -eu
[ "${POSTGRES_DB:-}" = pp_light_restore_test ]
mkdir /uploads /backups
export PGHOST=postgres PGUSER="$POSTGRES_USER" PGPASSWORD="$POSTGRES_PASSWORD" PGDATABASE="$POSTGRES_DB"
docker-entrypoint.sh postgres > /tmp/postgres.log 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
for i in $(seq 1 60); do
  pg_isready -q && break
  kill -0 "$server" && [ "$i" -lt 60 ] || { cat /tmp/postgres.log; exit 1; }
  sleep 1
done

sql() { psql -qtA -v ON_ERROR_STOP=1 -c "$1"; }
sql "CREATE TABLE sample AS SELECT 1 AS value"
echo first > /uploads/file
mkdir /uploads/nested
echo hidden > /uploads/nested/.keep
sh /backup.sh now
first=$(ls /backups)
sql "UPDATE sample SET value = 2"
echo second > /uploads/file
sh /backup.sh now
[ "$(ls /backups | wc -l)" -eq 2 ]
sh /backup.sh verify "$first"

# A broken attachment archive must leave both the live database and its files intact.
cp -r "/backups/$first" /backups/broken
echo broken > /backups/broken/uploads.tar.gz
if sh /backup.sh restore broken; then exit 1; fi
[ "$(sql 'SELECT value FROM sample')" = 2 ]
[ "$(cat /uploads/file)" = second ]

cp "/backups/$first/uploads.tar.gz" /backups/broken/
echo broken > /backups/broken/db.dump
if sh /backup.sh restore broken; then exit 1; fi
[ "$(sql 'SELECT value FROM sample')" = 2 ]
[ "$(cat /uploads/file)" = second ]

echo extra > /uploads/.extra
echo changed > /uploads/nested/.keep
sh /backup.sh restore "$first"
[ "$(sql 'SELECT value FROM sample')" = 1 ]
[ "$(cat /uploads/file)" = first ]
[ "$(cat /uploads/nested/.keep)" = hidden ]
[ ! -e /uploads/.extra ]
[ "$(ls -A /uploads | wc -l)" -eq 2 ]
[ "$(sql "SELECT count(*) FROM pg_database WHERE datname ~ '^pp_(previous|restore)_'")" = 0 ]
echo "Backup round trip passed"
