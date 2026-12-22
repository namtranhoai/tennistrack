#!/usr/bin/env bash
# Backs up TennisTrack: the database and the uploaded images. Runs on the server host.
#
#   deploy/backup.sh           make a backup, delete old ones, copy to BACKUP_REMOTE if set
#   deploy/backup.sh check     restore the newest backup into a temporary database and count the rows
#
# Settings come from the environment or from deploy/backup.env. See "Sao lưu" in DEPLOY.md.
set -euo pipefail
umask 077 # backups hold emails and password hashes

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
if [[ -f $here/backup.env ]]; then
    # shellcheck source=/dev/null
    source "$here/backup.env"
fi

BACKUP_DIR=${BACKUP_DIR:-/srv/hosting/backups/tennistrack}
KEEP_DAYS=${KEEP_DAYS:-14}          # daily backups
KEEP_MONTHS=${KEEP_MONTHS:-12}      # backups made on the 1st of a month
BACKUP_REMOTE=${BACKUP_REMOTE:-}    # rclone path of the copy outside this server
BACKUP_PING_URL=${BACKUP_PING_URL:-} # requested after a successful backup (Uptime Kuma push monitor)
PG_CONTAINER=${PG_CONTAINER:-postgresql}
PG_USER=${PG_USER:-postgres}
DB_NAME=${DB_NAME:-tennistrack}
UPLOADS_VOLUME=${UPLOADS_VOLUME:-tennistrack_uploads}
CHECK_DB=tennistrack_restore_check  # only ever used by "check"

log() { echo "$(date '+%F %T') $*"; }
die() { log "ERROR: $*" >&2; exit 1; }
pg() { docker exec -i "$PG_CONTAINER" "$@"; }

[[ $KEEP_DAYS =~ ^[1-9][0-9]*$ && $KEEP_MONTHS =~ ^[0-9]+$ ]] || die "KEEP_DAYS and KEEP_MONTHS must be numbers (KEEP_DAYS at least 1)"

backup() {
    mkdir -p "$BACKUP_DIR"
    exec 9>"$BACKUP_DIR/.lock"
    flock -n 9 || die "another backup is running"

    local name tmp
    name=$(date +%F_%H%M%S)
    tmp=$BACKUP_DIR/.partial-$name
    mkdir "$tmp"
    # shellcheck disable=SC2064 # the path is known now, and local
    trap "rm -rf '$tmp'" EXIT

    pg pg_dump -U "$PG_USER" -Fc "$DB_NAME" > "$tmp/database.dump"
    pg pg_restore --list < "$tmp/database.dump" > /dev/null || die "the database dump is not readable"
    docker volume inspect "$UPLOADS_VOLUME" > /dev/null || die "volume $UPLOADS_VOLUME not found"
    docker run --rm -v "$UPLOADS_VOLUME":/uploads:ro alpine tar cf - -C /uploads . | gzip > "$tmp/uploads.tar.gz"
    tar tzf "$tmp/uploads.tar.gz" > /dev/null || die "the image archive is not readable"

    # Only complete backups get a final name
    mv "$tmp" "$BACKUP_DIR/$name"
    log "saved $BACKUP_DIR/$name ($(du -sh "$BACKUP_DIR/$name" | cut -f1))"

    prune
    if [[ -n $BACKUP_REMOTE ]]; then
        # copy, not sync: a server that lost its files must not empty the remote
        rclone copy "$BACKUP_DIR/$name" "$BACKUP_REMOTE/$name"
        log "copied to $BACKUP_REMOTE/$name"
    fi
    if [[ -n $BACKUP_PING_URL ]]; then
        curl -fsS -m 10 --retry 3 -o /dev/null "$BACKUP_PING_URL"
    fi
}

backups() {
    find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended \
        -regex '.*/[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}' -printf '%f\n' | sort
}

# Goes by the date in the folder name, and never touches anything else in BACKUP_DIR
prune() {
    local daily monthly name
    daily=$(date -d "-$KEEP_DAYS days" +%F)
    monthly=$(date -d "$(date +%Y-%m-01) -$KEEP_MONTHS months" +%F)
    for name in $(backups); do
        [[ ${name%_*} > $daily ]] && continue
        [[ ${name:8:2} == 01 && ${name%_*} > $monthly ]] && continue
        rm -rf "${BACKUP_DIR:?}/$name"
        log "deleted old backup $name"
    done
}

check() {
    local name table count
    name=$(backups | tail -1)
    [[ -n $name ]] || die "no backup in $BACKUP_DIR"
    log "checking $name"

    trap 'pg dropdb -U "$PG_USER" --if-exists "$CHECK_DB"' EXIT
    pg dropdb -U "$PG_USER" --if-exists "$CHECK_DB"
    pg createdb -U "$PG_USER" "$CHECK_DB"
    pg pg_restore -U "$PG_USER" --exit-on-error -d "$CHECK_DB" < "$BACKUP_DIR/$name/database.dump"
    for table in app_users teams players matches tournaments; do
        count=$(pg psql -U "$PG_USER" -d "$CHECK_DB" -Atc "select count(*) from $table")
        log "  $table: $count rows"
    done
    log "  images: $(tar tzf "$BACKUP_DIR/$name/uploads.tar.gz" | grep -vc '/$' || true) files"
    log "backup $name can be restored"
}

case ${1:-backup} in
    backup) backup ;;
    check) check ;;
    *) die "usage: $0 [backup|check]" ;;
esac
