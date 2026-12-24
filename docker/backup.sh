#!/bin/sh
# pp_light backups: database dump + attachments into /backups/<timestamp>/, old ones are pruned.
#   backup.sh          service mode: daily at BACKUP_HOUR (default 2 o'clock) plus runs requested in the web UI
#                      (table backup_runs, checked every 10 seconds); keeps BACKUP_KEEP_DAYS days (default 14)
#   backup.sh now      one backup right away
#   backup.sh verify <timestamp>    read both archives without changing live data
#   backup.sh restore <timestamp>   restore that backup (stop app and worker first!)
set -eu
BACKUP_HOUR="${BACKUP_HOUR:-2}"
BACKUP_KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
case "$BACKUP_HOUR" in
  [0-9] | [01][0-9] | 2[0-3]) ;;
  *) echo "BACKUP_HOUR muss eine Stunde von 0 bis 23 sein, ist aber: $BACKUP_HOUR" >&2; exit 1 ;;
esac
export PGHOST=postgres PGUSER="$POSTGRES_USER" PGPASSWORD="$POSTGRES_PASSWORD" PGDATABASE="$POSTGRES_DB"

# SQL against the app database; prints the result, stays quiet and fails softly while the table does not exist yet.
sql() {
  psql -qtA -v ON_ERROR_STOP=1 "$@" 2>/dev/null
}

backup() {
  base=$(date +%Y-%m-%d_%H%M)
  stamp="$base"
  n=1
  # Never replace a successful backup or write into another run's staging directory.
  while [ -e "/backups/$stamp" ] || [ -e "/backups/.unfinished-$stamp" ]; do
    n=$((n + 1))
    stamp="${base}_$n"
  done
  tmp="/backups/.unfinished-$stamp"
  # Explicit checks: `set -e` does not apply while backup runs inside `if`.
  mkdir "$tmp" || return 1
  [ ! -e "/backups/$stamp" ] || { rmdir "$tmp"; return 1; }
  pg_dump --format=custom --file="$tmp/db.dump" || { rm -rf "$tmp"; return 1; }
  tar -czf "$tmp/uploads.tar.gz" -C /uploads . || { rm -rf "$tmp"; return 1; }
  # Only complete backups get a real name.
  mv "$tmp" "/backups/$stamp" || return 1
  find /backups -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +"$BACKUP_KEEP_DAYS" -exec rm -rf {} +
  BACKUP_NAME="$stamp"
  BACKUP_BYTES=$(( $(du -sk "/backups/$stamp" | cut -f1) * 1024 ))
  echo "$(date '+%F %T') Backup fertig: $stamp ($(du -sh "/backups/$stamp" | cut -f1))"
}

# Runs a backup for the backup_runs row $1 and records the outcome there.
run_logged() {
  id="$1"
  if backup 2>/tmp/backup-error; then
    sql -c "UPDATE backup_runs SET status = 'done', name = '$BACKUP_NAME', size_bytes = $BACKUP_BYTES, finished_at = now() WHERE id = '$id'" || true
    return 0
  fi
  message=$(tail -c 1000 /tmp/backup-error)
  echo "$(date '+%F %T') Backup fehlgeschlagen: $message" >&2
  # psql variables only expand in input from stdin – :'error' quotes the message safely.
  printf "%s" "UPDATE backup_runs SET status = 'failed', error = :'error', finished_at = now() WHERE id = '$id'" |
    sql -v error="${message:-Unbekannter Fehler}" || true
  return 1
}

check_backup() {
  case "${1:?Welches Backup? z. B. 2026-10-02_0200}" in
    */*|.|..) echo "Bitte nur den Ordnernamen angeben." >&2; exit 1 ;;
  esac
  dir="/backups/$1"
  [ -f "$dir/db.dump" ] && [ -f "$dir/uploads.tar.gz" ] || { echo "Kein vollständiges Backup in $dir" >&2; exit 1; }
  gzip -t "$dir/uploads.tar.gz"
}

verify() {
  check_backup "$1"
  tar -tzf "$dir/uploads.tar.gz" > /dev/null
  pg_restore --exit-on-error --file=/dev/null "$dir/db.dump"
  echo "Datenbank-Dump und Anhänge lesbar: $1"
}

move_contents() {
  # Include dotfiles but never . or .., and stop on the first failed rename.
  for file in "$1"/* "$1"/.[!.]* "$1"/..?*; do
    [ "$file" != "$staging" ] || continue
    if [ -e "$file" ] || [ -L "$file" ]; then mv "$file" "$2/"; fi
  done
}

restore() {
  check_backup "$1"
  # Extract on the uploads volume before replacing anything. Corruption or lack of
  # space must fail while both the live database and its files are still intact.
  staging=$(mktemp -d /uploads/.restore.XXXXXXXX)
  trap 'rm -rf "$staging"' EXIT
  mkdir "$staging/next" "$staging/previous"
  tar -xzpf "$dir/uploads.tar.gz" -C "$staging/next"
  # Restore into a fresh database first; only a complete restore replaces the live one.
  tmpdb="pp_restore_${staging##*.}"
  createdb "$tmpdb"
  if ! pg_restore --no-owner --exit-on-error --dbname="$tmpdb" "$dir/db.dump"; then
    dropdb "$tmpdb"
    exit 1
  fi
  # Both renames must succeed together. An active connection aborts the switch.
  previous="pp_previous_${staging##*.}"
  if ! psql --dbname=postgres -q -v ON_ERROR_STOP=1 -v live="$POSTGRES_DB" -v tmpdb="$tmpdb" -v previous="$previous" <<'SQL'
BEGIN;
ALTER DATABASE :"live" RENAME TO :"previous";
ALTER DATABASE :"tmpdb" RENAME TO :"live";
COMMIT;
SQL
  then
    dropdb "$tmpdb"
    exit 1
  fi
  # Keep both versions until the last move has succeeded, including hidden files.
  trap - EXIT
  move_contents /uploads "$staging/previous"
  move_contents "$staging/next" /uploads
  dropdb "$previous"
  rm -rf "$staging"
  echo "Wiederhergestellt: $1 – jetzt app und worker wieder starten."
}

# The day's backup is still missing and its hour has come. Not only during that very hour: it may not exist
# (start of summer time) or the server may have been off.
daily_due() {
  [ "$(date +%H)" -ge "$BACKUP_HOUR" ] || return 1
  [ "$(cat /backups/.last-run 2>/dev/null)" != "$(date +%F)" ] && [ "$(date +%s)" -ge "$retry_at" ]
}

serve() {
  retry_at=0
  echo "Tägliches Backup um $BACKUP_HOUR Uhr, Aufbewahrung $BACKUP_KEEP_DAYS Tage; Aufträge aus der Weboberfläche werden alle 10 Sekunden abgeholt."
  # A run that was going when the service stopped will never finish.
  sql -c "UPDATE backup_runs SET status = 'failed', error = 'Abgebrochen: Backup-Dienst wurde neu gestartet.', finished_at = now() WHERE status = 'running'" >/dev/null || true
  while true; do
    # Requested in the web UI?
    id=$(sql -c "UPDATE backup_runs SET status = 'running', started_at = now() WHERE id = (SELECT id FROM backup_runs WHERE status = 'pending' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id" || true)
    [ -n "$id" ] && { run_logged "$id" || true; }

    # Daily run; a failed run is retried after 15 minutes instead of stopping the loop.
    if daily_due; then
      # The day it started counts: a run past midnight must not use up the next day's backup.
      today=$(date +%F)
      retry_at=$(( $(date +%s) + 900 ))
      id=$(sql -c "INSERT INTO backup_runs (trigger, status, started_at) VALUES ('scheduled', 'running', now()) RETURNING id" || true)
      if [ -n "$id" ]; then
        run_logged "$id" && echo "$today" > /backups/.last-run || true
      elif backup; then
        # Table not there yet (first start before the app migrated): back up anyway, just unlogged.
        echo "$today" > /backups/.last-run
      fi
    fi
    sleep 10
  done
}

case "${1:-serve}" in
  now) backup ;;
  verify) verify "${2:-}" ;;
  restore) restore "${2:-}" ;;
  serve | loop) serve ;;
  *) echo "Aufruf: backup.sh [now | verify <timestamp> | restore <timestamp>]" >&2; exit 1 ;;
esac
