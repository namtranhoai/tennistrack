#!/usr/bin/env bash
# Downloads player avatars still stored on Supabase Storage into the API's
# upload volume and points players.avatar_url at /uploads/avatars/<file>.
# Safe to run again: only rows whose URL still contains "supabase" are touched.
#
#   cd /srv/hosting/websites/tennistrack.namtran.ca && bash deploy/move-supabase-avatars.sh
set -euo pipefail
cd "$(dirname "$0")/.."

DATABASE_URL=$(grep '^DATABASE_URL=' .env | cut -d= -f2-)
LOCAL_URL=${DATABASE_URL/@postgresql:5432/@127.0.0.1:5432}
VOLUME=tennistrack_uploads

docker run --rm -i --network host -e DB="$LOCAL_URL" -v "$VOLUME":/u alpine:3 sh -eu <<'SH'
apk add -q --no-cache curl postgresql17-client >/dev/null
mkdir -p /u/avatars
psql "$DB" -At -F '|' -c "select player_id, avatar_url from players where avatar_url like '%supabase%'" > /tmp/list
echo "$(wc -l < /tmp/list) avatar(s) to move"
while IFS='|' read -r id url; do
    [ -n "$id" ] || continue
    ext=$(echo "${url%%\?*}" | sed -n 's/.*\.\([A-Za-z0-9]\{2,4\}\)$/\1/p' | tr 'A-Z' 'a-z')
    case "$ext" in jpg|jpeg|png|webp|gif) ;; *) ext=jpg ;; esac
    name="$(cat /proc/sys/kernel/random/uuid).$ext"
    if curl -fsSL --max-time 60 -o "/u/avatars/$name" "$url"; then
        echo "update players set avatar_url = :'url' where player_id = :'id';" \
            | psql "$DB" -q -v ON_ERROR_STOP=1 -v id="$id" -v url="/uploads/avatars/$name"
        echo "player $id -> /uploads/avatars/$name"
    else
        rm -f "/u/avatars/$name"
        echo "player $id: download FAILED, left unchanged ($url)"
    fi
done < /tmp/list
chown -R 1000:1000 /u/avatars
SH
