#!/usr/bin/env bash
# Imports the old Supabase data into the tennistrack database on this server.
# Asks for the Supabase connection string without showing it, so it never
# appears in chat, shell history or files.
#
#   cd /srv/hosting/websites/tennistrack.namtran.ca && bash deploy/import-supabase.sh
set -euo pipefail
cd "$(dirname "$0")/.."

DATABASE_URL=$(grep '^DATABASE_URL=' .env | cut -d= -f2-)
[ -n "$DATABASE_URL" ] || { echo "DATABASE_URL missing in .env" >&2; exit 1; }

echo "Paste the Supabase connection string (Session pooler URI, with your database password),"
echo "then press Enter. Nothing is shown while you paste."
read -rs SUPABASE_DB_URL
echo
[ -n "$SUPABASE_DB_URL" ] || { echo "Empty, nothing done." >&2; exit 1; }

docker run --rm -i --network database-network \
    -e SUPABASE_DB_URL="$SUPABASE_DB_URL" -e DATABASE_URL="$DATABASE_URL" \
    -v "$PWD/server":/s:ro postgres:17-bookworm \
    bash /s/scripts/import-from-supabase.sh

echo "Restarting the API so it sees the tables..."
docker compose restart api >/dev/null
echo "Import finished."
