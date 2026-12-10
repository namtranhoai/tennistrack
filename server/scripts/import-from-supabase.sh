#!/usr/bin/env bash
# Copies all TennisTrack data (users, teams, players, matches, tournaments,
# ratings) from the old Supabase database into your own PostgreSQL.
#
# Usage (on the server, needs psql):
#   export SUPABASE_DB_URL='postgresql://postgres.xxxx:PASSWORD@aws-0-xx.pooler.supabase.com:5432/postgres'
#   export DATABASE_URL='postgresql://tennistrack:PASSWORD@localhost:5432/tennistrack'
#   bash server/scripts/import-from-supabase.sh
#
# - Run it on an EMPTY target database (it stops if data already exists).
# - Users keep their passwords: Supabase stores bcrypt hashes, which the new API accepts.
# - Tables that do not exist in Supabase (e.g. tournaments if that migration was
#   never run there) are skipped.
set -euo pipefail

: "${SUPABASE_DB_URL:?Set SUPABASE_DB_URL to the Supabase connection string}"
: "${DATABASE_URL:?Set DATABASE_URL to your own PostgreSQL connection string}"

HERE="$(cd "$(dirname "$0")" && pwd)"
SRC=(psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -X -q)
DST=(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -X -q)

echo "==> Applying schema to target"
"${DST[@]}" -f "$HERE/../db/schema.sql"

existing=$("${DST[@]}" -At -c "select (select count(*) from app_users) + (select count(*) from teams)")
if [ "$existing" != "0" ]; then
    echo "Target database already has users or teams. Use an empty database." >&2
    exit 1
fi

echo "==> Users (auth.users -> app_users)"
"${SRC[@]}" -c "\copy (select id, email, coalesce(encrypted_password, ''), raw_user_meta_data->>'full_name', created_at, last_sign_in_at from auth.users where email is not null) to stdout with csv" \
    | "${DST[@]}" -c "\copy app_users (id, email, password_hash, full_name, created_at, last_sign_in_at) from pstdin with csv"

# Parent tables before children
TABLES=(
    profiles teams team_members players
    tournaments tournament_pairs matches match_players sets
    set_player_tech_stats set_player_tactical_stats set_player_physical_mental_stats
    team_elo_settings rating_history
)

columns_of() { # $1 = psql array name, $2 = table
    local -n cmd=$1
    "${cmd[@]}" -At -c "select column_name from information_schema.columns where table_schema = 'public' and table_name = '$2' order by ordinal_position"
}

for t in "${TABLES[@]}"; do
    src_cols=$(columns_of SRC "$t" || true)
    if [ -z "$src_cols" ]; then
        echo "==> $t: not in Supabase, skipped"
        continue
    fi
    dst_cols=$(columns_of DST "$t")
    # Columns present on both sides, in target order
    common=$(comm -12 <(echo "$dst_cols" | sort) <(echo "$src_cols" | sort))
    cols=$(echo "$dst_cols" | grep -Fxf <(echo "$common") | sed 's/.*/"&"/' | paste -sd, -)
    missing=$(comm -23 <(echo "$src_cols" | sort) <(echo "$dst_cols" | sort) | paste -sd' ' -)
    [ -n "$missing" ] && echo "    note: $t columns not copied (not in new schema): $missing"
    count=$("${SRC[@]}" -At -c "select count(*) from public.\"$t\"")
    echo "==> $t: $count rows"
    "${SRC[@]}" -c "\copy (select $cols from public.\"$t\") to stdout with csv" \
        | "${DST[@]}" -c "\copy \"$t\" ($cols) from pstdin with csv"
done

echo "==> Resetting id counters"
"${DST[@]}" <<'SQL'
do $$
declare r record;
begin
    for r in
        select table_name, column_name from information_schema.columns
        where table_schema = current_schema() and is_identity = 'YES'
    loop
        execute format(
            'select setval(pg_get_serial_sequence(%L, %L), coalesce((select max(%I) from %I), 0) + 1, false)',
            r.table_name, r.column_name, r.column_name, r.table_name
        );
    end loop;
end $$;
SQL

echo "Done. Avatar images still point to Supabase Storage URLs; they keep working while that project exists."
