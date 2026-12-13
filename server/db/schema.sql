-- =====================================================================
-- TennisTrack schema for PostgreSQL.
--
--   psql "$DATABASE_URL" -f server/db/schema.sql
--
-- Idempotent: safe to run again. Access control lives in the API server
-- (server/src/policies.ts), not in row-level security.
-- Requires PostgreSQL 13+ (gen_random_uuid is built in).
-- =====================================================================

create extension if not exists citext;

-- ---------------------------------------------------------------------
-- Users and profiles
-- ---------------------------------------------------------------------
create table if not exists app_users (
    id             uuid primary key default gen_random_uuid(),
    email          citext not null unique,
    password_hash  text   not null,          -- bcrypt
    full_name      text,
    created_at     timestamptz not null default now(),
    last_sign_in_at timestamptz
);
-- Set when a team admin creates the account or resets its password:
-- the user must pick a new password at next sign-in.
alter table app_users add column if not exists must_change_password boolean not null default false;
-- Bumped on every password change; sessions signed with an older value stop working.
alter table app_users add column if not exists session_version integer not null default 0;
-- Set when a system admin locks the account: it cannot sign in until unlocked.
alter table app_users add column if not exists locked_at timestamptz;

-- "Forgot password" links. Only a SHA-256 of the token is kept; a token works
-- once and expires (see server/src/passwordReset.ts).
create table if not exists password_reset_tokens (
    id         uuid primary key default gen_random_uuid(),
    user_id    uuid not null references app_users(id) on delete cascade,
    token_hash text not null unique,
    expires_at timestamptz not null,
    used_at    timestamptz,
    created_at timestamptz not null default now()
);
create index if not exists password_reset_tokens_user_idx on password_reset_tokens (user_id, created_at);

create table if not exists profiles (
    id         uuid primary key references app_users(id) on delete cascade,
    full_name  text,
    role       text,
    created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Teams
-- ---------------------------------------------------------------------
create table if not exists teams (
    id         uuid primary key default gen_random_uuid(),
    name       text not null,
    created_by uuid references app_users(id) on delete set null,
    created_at timestamptz not null default now()
);

create table if not exists team_members (
    id         uuid primary key default gen_random_uuid(),
    team_id    uuid not null references teams(id) on delete cascade,
    user_id    uuid not null references app_users(id) on delete cascade,
    role       text not null default 'member',
    status     text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
    is_active  boolean not null default true,
    created_at timestamptz not null default now(),
    unique (team_id, user_id)
);
create index if not exists team_members_user_idx on team_members (user_id, status);
-- Set when a team admin adds an existing account that was in no team. Until that
-- person signs in again, the team admin cannot reset their password.
alter table team_members add column if not exists added_directly_at timestamptz;

-- Roles: admin (manages the team), member (adds and edits data), viewer (read only).
alter table team_members drop constraint if exists team_members_role_check;
alter table team_members add constraint team_members_role_check check (role in ('admin', 'member', 'viewer'));

create or replace function app_is_member(p_team_id uuid, p_user_id uuid)
returns boolean language sql stable as $$
    select exists (
        select 1 from team_members tm
        where tm.team_id = p_team_id and tm.user_id = p_user_id
          and tm.status = 'approved' and coalesce(tm.is_active, true)
    );
$$;

create or replace function app_is_admin(p_team_id uuid, p_user_id uuid)
returns boolean language sql stable as $$
    select exists (
        select 1 from team_members tm
        where tm.team_id = p_team_id and tm.user_id = p_user_id
          and tm.status = 'approved' and tm.role = 'admin' and coalesce(tm.is_active, true)
    );
$$;

-- Can add and change the team's data (admins and members, not viewers).
create or replace function app_can_edit(p_team_id uuid, p_user_id uuid)
returns boolean language sql stable as $$
    select exists (
        select 1 from team_members tm
        where tm.team_id = p_team_id and tm.user_id = p_user_id
          and tm.status = 'approved' and tm.role in ('admin', 'member') and coalesce(tm.is_active, true)
    );
$$;

-- ---------------------------------------------------------------------
-- Players, matches, sets
-- ---------------------------------------------------------------------
create table if not exists players (
    player_id     bigint generated by default as identity primary key,
    full_name     text not null,
    gender        text,
    birth_date    date,
    dominant_hand text,
    backhand_type text,
    level         text,
    notes         text,
    avatar_url    text,
    team_id       uuid references teams(id) on delete cascade
);
create index if not exists players_team_idx on players (team_id);
-- The team member this player is ("my profile"). Set only through
-- /api/players/:id/link and /claim (server/src/players.ts), never by raw writes.
alter table players add column if not exists user_id uuid references app_users(id) on delete set null;
create unique index if not exists players_team_user_idx on players (team_id, user_id) where user_id is not null;
-- Set when the player's profile is shared publicly at /p/<token>; null = not shared.
alter table players add column if not exists public_token uuid unique;

create table if not exists tournaments (
    id               bigint generated by default as identity primary key,
    team_id          uuid not null references teams(id) on delete cascade,
    name             text not null,
    event_date       date not null,
    location         text,
    surface          text not null default 'hard',
    format           text not null default 'doubles' check (format in ('singles', 'doubles')),
    courts           integer not null default 1 check (courts between 1 and 20),
    start_time       time,
    slot_minutes     integer not null default 30 check (slot_minutes between 5 and 240),
    scoring          jsonb not null default '{}'::jsonb,
    points_for_win   integer not null default 1,
    status           text not null default 'scheduled' check (status in ('scheduled', 'in_progress', 'completed')),
    public_token     uuid unique,
    notes            text,
    created_by       uuid references app_users(id) on delete set null,
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now()
);
create index if not exists tournaments_team_idx on tournaments (team_id, event_date desc);
-- Poster and info shown on the tournament and its public page.
alter table tournaments add column if not exists poster_url text;
alter table tournaments add column if not exists rules      text;
alter table tournaments add column if not exists prizes     text;
alter table tournaments add column if not exists organizer  text;
alter table tournaments add column if not exists contact    text;
-- Only posters uploaded through /api/uploads/poster, never outside links.
alter table tournaments drop constraint if exists tournaments_poster_url_check;
alter table tournaments add constraint tournaments_poster_url_check
    check (poster_url is null or poster_url ~ '^/uploads/posters/[0-9a-f-]{36}\.(jpg|png|webp)$');
alter table tournaments drop constraint if exists tournaments_info_length_check;
alter table tournaments add constraint tournaments_info_length_check check (
    coalesce(length(rules), 0) <= 20000 and coalesce(length(prizes), 0) <= 2000
    and coalesce(length(organizer), 0) <= 200 and coalesce(length(contact), 0) <= 500
);

create table if not exists tournament_pairs (
    id             bigint generated by default as identity primary key,
    tournament_id  bigint not null references tournaments(id) on delete cascade,
    seed           integer not null,
    player1_id     bigint references players(player_id) on delete set null,
    player1_name   text not null,
    player2_id     bigint references players(player_id) on delete set null,
    player2_name   text,
    unique (tournament_id, seed)
);
create index if not exists tournament_pairs_tournament_idx on tournament_pairs (tournament_id);

create table if not exists matches (
    match_id           bigint generated by default as identity primary key,
    match_date         date not null,
    location           text,
    surface            text not null default 'hard',
    weather            text,
    tournament_name    text,
    match_type         text,
    pre_match_strategy text,
    final_result       text,
    score_line         text,
    notes              text,
    format             text not null default 'singles' check (format in ('singles', 'doubles')),
    team_id            uuid references teams(id) on delete cascade,
    status             text not null default 'completed' check (status in ('scheduled', 'in_progress', 'completed')),
    started_at         timestamptz,
    completed_at       timestamptz,
    tournament_id      bigint references tournaments(id) on delete cascade,
    round_no           integer,
    match_no           integer,
    scheduled_time     time,
    court              text,
    pair_a_id          bigint references tournament_pairs(id) on delete set null,
    pair_b_id          bigint references tournament_pairs(id) on delete set null
);
create index if not exists matches_team_idx on matches (team_id, match_date desc);
create index if not exists matches_tournament_idx on matches (tournament_id, match_no);

create table if not exists match_players (
    match_player_id bigint generated by default as identity primary key,
    match_id        bigint not null references matches(match_id) on delete cascade,
    player_id       bigint references players(player_id) on delete set null,
    display_name    text not null,
    side            text not null check (side in ('A', 'B')),
    role            text not null,
    is_tracked      boolean not null default false
);
create index if not exists match_players_match_idx on match_players (match_id);
create index if not exists match_players_player_idx on match_players (player_id);

create table if not exists sets (
    set_id          bigint generated by default as identity primary key,
    match_id        bigint not null references matches(match_id) on delete cascade,
    set_number      integer not null,
    tiebreak_played boolean default false,
    tiebreak_score  text,
    notes           text,
    games_side_a    integer,
    games_side_b    integer,
    started_at      timestamptz,
    completed_at    timestamptz
);
create index if not exists sets_match_idx on sets (match_id);

create table if not exists set_player_tech_stats (
    set_player_tech_id      bigint generated by default as identity primary key,
    set_id                  bigint not null references sets(set_id) on delete cascade,
    match_player_id         bigint not null references match_players(match_player_id) on delete cascade,
    first_serve_in          integer, first_serve_total integer, first_serve_points_won integer,
    second_serve_in         integer, second_serve_total integer, second_serve_points_won integer,
    aces                    integer, double_faults integer, serve_plus1_points_won integer,
    returns_in              integer, returns_total integer, deep_returns integer,
    return_winners          integer, return_unforced_errors integer,
    breaks_won              integer, break_points_won integer, break_points_total integer,
    avg_rally_length        numeric, long_rallies_won integer, long_rallies_lost integer,
    attacking_points_played integer, attacking_points_won integer,
    defensive_points_played integer, defensive_points_won integer,
    fh_winners              integer, fh_unforced_errors integer, fh_forced_errors_drawn integer,
    bh_winners              integer, bh_unforced_errors integer, bh_forced_errors_drawn integer,
    net_approaches          integer, net_points_won integer,
    volley_winners          integer, volley_errors integer,
    smash_winners           integer, smash_errors integer,
    unique (set_id, match_player_id)
);

create table if not exists set_player_tactical_stats (
    set_player_tactical_id bigint generated by default as identity primary key,
    set_id                 bigint not null references sets(set_id) on delete cascade,
    match_player_id        bigint not null references match_players(match_player_id) on delete cascade,
    game_deuce_played      integer, game_deuce_won integer,
    bp_saved               integer, bp_faced integer,
    game_from_40_0_lost    integer,
    deep_shots             integer, mid_court_shots integer, short_balls_given integer,
    shots_to_opponent_bh   integer, shots_to_opponent_fh integer,
    unique (set_id, match_player_id)
);

create table if not exists set_player_physical_mental_stats (
    set_player_pm_id    bigint generated by default as identity primary key,
    set_id              bigint not null references sets(set_id) on delete cascade,
    match_player_id     bigint not null references match_players(match_player_id) on delete cascade,
    speed_rating        integer, recovery_rating integer, fatigue_errors integer,
    confidence_rating   integer, emotion_control integer, focus_rating integer,
    tactical_adjustment integer,
    coach_notes         text,
    unique (set_id, match_player_id)
);

-- ---------------------------------------------------------------------
-- Elo
-- ---------------------------------------------------------------------
create table if not exists team_elo_settings (
    team_id    uuid primary key references teams(id) on delete cascade,
    rules      jsonb not null default '{}'::jsonb,
    updated_at timestamptz not null default now(),
    updated_by uuid references app_users(id) on delete set null
);

create table if not exists rating_history (
    id            bigint generated by default as identity primary key,
    team_id       uuid    not null references teams(id) on delete cascade,
    player_id     bigint  not null references players(player_id) on delete cascade,
    match_id      bigint  references matches(match_id) on delete cascade,
    seq           integer not null,
    kind          text    not null check (kind in ('match', 'decay')),
    event_date    date    not null,
    result        text check (result in ('win', 'loss')),
    format        text check (format in ('singles', 'doubles')),
    rating_before numeric(8,2) not null,
    rating_after  numeric(8,2) not null,
    delta         numeric(8,2) not null,
    k_factor      numeric(6,2),
    created_at    timestamptz not null default now()
);
create index if not exists rating_history_team_seq_idx    on rating_history (team_id, seq);
create index if not exists rating_history_team_player_idx on rating_history (team_id, player_id, seq);
create index if not exists rating_history_match_idx       on rating_history (match_id);

-- Atomic rebuild of a team's rating history. The API checks membership first.
create or replace function replace_team_rating_history(p_team_id uuid, p_rows jsonb)
returns integer language plpgsql as $$
declare
    v_count integer;
begin
    delete from rating_history where team_id = p_team_id;
    insert into rating_history (
        team_id, player_id, match_id, seq, kind, event_date, result, format,
        rating_before, rating_after, delta, k_factor
    )
    select
        p_team_id,
        (r->>'player_id')::bigint,
        nullif(r->>'match_id', '')::bigint,
        (r->>'seq')::integer,
        r->>'kind',
        (r->>'event_date')::date,
        nullif(r->>'result', ''),
        nullif(r->>'format', ''),
        (r->>'rating_before')::numeric,
        (r->>'rating_after')::numeric,
        (r->>'delta')::numeric,
        nullif(r->>'k_factor', '')::numeric
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as r;
    get diagnostics v_count = row_count;
    return v_count;
end;
$$;

-- Public read-only view of a tournament by share token (no login).
create or replace function get_public_tournament(p_token uuid)
returns jsonb language sql stable as $$
    select jsonb_build_object(
        'tournament', jsonb_build_object(
            'id', t.id, 'name', t.name, 'event_date', t.event_date, 'location', t.location,
            'surface', t.surface, 'format', t.format, 'courts', t.courts, 'scoring', t.scoring,
            'points_for_win', t.points_for_win, 'status', t.status, 'notes', t.notes,
            'start_time', t.start_time, 'poster_url', t.poster_url, 'rules', t.rules,
            'prizes', t.prizes, 'organizer', t.organizer, 'contact', t.contact
        ),
        'pairs', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', p.id, 'seed', p.seed,
                'player1_id', p.player1_id, 'player1_name', p.player1_name,
                'player2_id', p.player2_id, 'player2_name', p.player2_name
            ) order by p.seed)
            from tournament_pairs p where p.tournament_id = t.id
        ), '[]'::jsonb),
        'matches', coalesce((
            select jsonb_agg(jsonb_build_object(
                'match_id', m.match_id, 'round_no', m.round_no, 'match_no', m.match_no,
                'scheduled_time', m.scheduled_time, 'court', m.court,
                'pair_a_id', m.pair_a_id, 'pair_b_id', m.pair_b_id,
                'status', m.status, 'final_result', m.final_result, 'score_line', m.score_line,
                'sets', coalesce((
                    select jsonb_agg(jsonb_build_object(
                        'set_number', s.set_number, 'games_side_a', s.games_side_a,
                        'games_side_b', s.games_side_b, 'tiebreak_score', s.tiebreak_score
                    ) order by s.set_number)
                    from sets s where s.match_id = m.match_id
                ), '[]'::jsonb)
            ) order by m.match_no)
            from matches m where m.tournament_id = t.id
        ), '[]'::jsonb)
    )
    from tournaments t
    where t.public_token = p_token;
$$;

-- ---------------------------------------------------------------------
-- Activity log: who did what, and when (signed-in users and guests).
-- Written only by the API (server/src/activity.ts); not exposed through
-- /api/query. Admins read it through GET /api/activity.
--   actor_type: guest  = not signed in (identified by visitor_id only)
--               user   = signed in, not (yet) an approved team member
--               member = approved, active member of a team
--               admin  = approved, active admin of a team
-- No passwords or form values are stored; IPs are shortened (last part zeroed).
-- ---------------------------------------------------------------------
create table if not exists activity_log (
    id          bigint generated by default as identity primary key,
    occurred_at timestamptz not null default now(),
    actor_type  text not null check (actor_type in ('guest', 'user', 'member', 'admin')),
    user_id     uuid references app_users(id) on delete set null,
    visitor_id  uuid,
    team_id     uuid references teams(id) on delete cascade,
    action      text not null,
    entity      text,
    entity_id   text,
    path        text,
    ip          text,
    user_agent  text,
    details     jsonb
);
create index if not exists activity_log_time_idx on activity_log (occurred_at desc);
create index if not exists activity_log_team_time_idx on activity_log (team_id, occurred_at desc);
create index if not exists activity_log_user_time_idx on activity_log (user_id, occurred_at desc);

-- ---------------------------------------------------------------------
-- Notifications and periodic summaries (server/src/notify*.ts, digest.ts).
-- Written only by the API; not exposed through /api/query.
-- ---------------------------------------------------------------------
-- "Your" matches and ranking come from players.user_id (see the players table).

create table if not exists notifications (
    id            bigint generated by default as identity primary key,
    user_id       uuid not null references app_users(id) on delete cascade,
    team_id       uuid references teams(id) on delete cascade,
    type          text not null,
    -- One notification per (user, dedupe_key): restarts and retries never repeat one.
    dedupe_key    text not null,
    title         text not null,
    body          text,
    link          text,
    data          jsonb,
    -- false when the person turned this type off in the app but wants the email.
    in_app        boolean not null default true,
    created_at    timestamptz not null default now(),
    read_at       timestamptz,
    email_status  text not null default 'none'
                  check (email_status in ('none', 'pending', 'sending', 'sent', 'failed', 'skipped')),
    email_attempts integer not null default 0,
    email_sent_at timestamptz,
    email_tried_at timestamptz,
    email_error   text,
    unique (user_id, dedupe_key)
);
create index if not exists notifications_user_time_idx on notifications (user_id, created_at desc);
create index if not exists notifications_email_idx on notifications (email_status, created_at)
    where email_status in ('pending', 'sending');

-- Per person and type: in the app and/or by email. No row = the default for that type.
create table if not exists notification_prefs (
    user_id    uuid not null references app_users(id) on delete cascade,
    type       text not null,
    in_app     boolean not null default true,
    email      boolean not null default true,
    updated_at timestamptz not null default now(),
    primary key (user_id, type)
);

-- Work to look at a little later (e.g. a match a minute after its last edit,
-- so a result typed in several steps gives one notification).
create table if not exists notification_jobs (
    kind       text not null,
    ref        text not null,
    run_after  timestamptz not null default now(),
    attempts   integer not null default 0,
    last_error text,
    created_at timestamptz not null default now(),
    primary key (kind, ref)
);
create index if not exists notification_jobs_due_idx on notification_jobs (run_after);

-- One row per person and summary period: the unique key stops a second send.
create table if not exists digest_runs (
    id         bigint generated by default as identity primary key,
    user_id    uuid not null references app_users(id) on delete cascade,
    period     text not null check (period in ('week', 'month', 'year')),
    period_key text not null,
    status     text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'skipped', 'failed')),
    attempts   integer not null default 0,
    error      text,
    created_at timestamptz not null default now(),
    tried_at   timestamptz,
    sent_at    timestamptz,
    unique (user_id, period, period_key)
);
create index if not exists digest_runs_status_idx on digest_runs (status, created_at) where status in ('pending', 'sending');
