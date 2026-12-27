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
-- Who entered the match: members can only change their own (server/src/policies.ts)
alter table matches add column if not exists created_by uuid references app_users(id) on delete set null;
-- Set by a phone that saved the result while offline, so sending it twice adds it once (server/src/matches.ts)
alter table matches add column if not exists client_id uuid;
create unique index if not exists matches_client_id_idx on matches (created_by, client_id);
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
-- Tournament events (men's doubles, mixed...), registration, draws, brackets.
-- Writes that need care (registration, draw, results) go through
-- server/src/tournaments.ts.
-- ---------------------------------------------------------------------
alter table tournaments add column if not exists end_date              date;        -- null = one day
alter table tournaments add column if not exists day_end               time;        -- no match starts after this
alter table tournaments add column if not exists registration_open     boolean not null default false;
alter table tournaments add column if not exists registration_deadline timestamptz;
alter table tournaments add column if not exists registration_mode     text not null default 'auto';
alter table tournaments add column if not exists registration_info     text;        -- e.g. how to pay the fee
alter table tournaments add column if not exists results_published_at  timestamptz;
alter table tournaments drop constraint if exists tournaments_registration_check;
alter table tournaments add constraint tournaments_registration_check check (
    registration_mode in ('auto', 'manual') and coalesce(length(registration_info), 0) <= 2000
    and (end_date is null or end_date >= event_date)
);

create table if not exists tournament_events (
    id             bigint generated by default as identity primary key,
    tournament_id  bigint  not null references tournaments(id) on delete cascade,
    position       integer not null default 1,
    name           text    not null check (length(name) between 1 and 100),
    format         text    not null default 'doubles' check (format in ('singles', 'doubles')),
    category       text    not null default 'open' check (category in ('open', 'men', 'women', 'mixed')),
    draw_type      text    not null default 'round_robin' check (draw_type in ('round_robin', 'groups_knockout', 'knockout')),
    -- { groups, qualifiers, thirdPlace, legs }, see src/lib/tournament/draw.ts
    settings       jsonb   not null default '{}'::jsonb,
    scoring        jsonb   not null default '{}'::jsonb,
    points_for_win integer not null default 1 check (points_for_win between 1 and 10),
    slot_minutes   integer not null default 30 check (slot_minutes between 5 and 240),
    max_entries    integer check (max_entries between 2 and 256),
    fee            text check (length(fee) <= 100),
    eligibility    text check (length(eligibility) <= 300),
    drawn_at       timestamptz,
    -- Official places once published: [{ "place": 1, "pair_id": 12 }, ...]
    results        jsonb,
    created_at     timestamptz not null default now(),
    unique (id, tournament_id)
);
create index if not exists tournament_events_tournament_idx on tournament_events (tournament_id, position);

-- An entry (one player or one pair) in an event. Only 'confirmed' entries take part.
alter table tournament_pairs add column if not exists event_id      bigint;
alter table tournament_pairs add column if not exists status        text not null default 'confirmed';
alter table tournament_pairs add column if not exists group_no      integer;
alter table tournament_pairs add column if not exists paid          boolean not null default false;
alter table tournament_pairs add column if not exists checked_in_at timestamptz;
alter table tournament_pairs add column if not exists created_at    timestamptz not null default now();
alter table tournament_pairs alter column seed drop not null;
alter table tournament_pairs drop constraint if exists tournament_pairs_status_check;
alter table tournament_pairs add constraint tournament_pairs_status_check
    check (status in ('pending', 'confirmed', 'waitlist', 'withdrawn', 'declined'));
-- Seeds are numbered per event, no longer per tournament.
alter table tournament_pairs drop constraint if exists tournament_pairs_tournament_id_seed_key;
alter table tournament_pairs drop constraint if exists tournament_pairs_event_fk;
alter table tournament_pairs add constraint tournament_pairs_event_fk
    foreign key (event_id, tournament_id) references tournament_events (id, tournament_id) on delete cascade;
create index if not exists tournament_pairs_event_idx on tournament_pairs (event_id, seed);

-- Contact details and the private link of whoever registered. Not exposed
-- through /api/query or the public page: only editors see them.
create table if not exists tournament_entry_contacts (
    pair_id      bigint primary key references tournament_pairs(id) on delete cascade,
    email        text check (length(email) <= 200),
    phone        text check (length(phone) <= 50),
    note         text check (length(note) <= 500),
    user_id      uuid references app_users(id) on delete set null,
    manage_token uuid not null unique default gen_random_uuid(),
    created_at   timestamptz not null default now()
);

alter table matches add column if not exists event_id            bigint;
alter table matches add column if not exists stage               text;     -- 'group' | 'knockout' | 'third_place'
alter table matches add column if not exists group_no            integer;
alter table matches add column if not exists bracket_round       integer;  -- 1 = first knockout round
alter table matches add column if not exists bracket_pos         integer;  -- 1 = top of the bracket
alter table matches add column if not exists next_match_id       bigint references matches(match_id) on delete set null;
alter table matches add column if not exists next_slot           text;
alter table matches add column if not exists loser_next_match_id bigint references matches(match_id) on delete set null;
alter table matches add column if not exists loser_next_slot     text;
-- Where a side comes from when it is a group place: '2:1' = group 2, 1st place.
alter table matches add column if not exists source_a            text;
alter table matches add column if not exists source_b            text;
-- walkover: the other side did not show up (no Elo). retired: stopped midway.
alter table matches add column if not exists result_type         text not null default 'normal';
alter table matches drop constraint if exists matches_tournament_draw_check;
alter table matches add constraint matches_tournament_draw_check check (
    (stage is null or stage in ('group', 'knockout', 'third_place'))
    and (next_slot is null or next_slot in ('A', 'B'))
    and (loser_next_slot is null or loser_next_slot in ('A', 'B'))
    and result_type in ('normal', 'walkover', 'retired')
);
alter table matches drop constraint if exists matches_event_fk;
alter table matches add constraint matches_event_fk
    foreign key (event_id, tournament_id) references tournament_events (id, tournament_id) on delete cascade;
create index if not exists matches_event_idx on matches (event_id);
create index if not exists matches_next_idx on matches (next_match_id) where next_match_id is not null;
create index if not exists matches_loser_next_idx on matches (loser_next_match_id) where loser_next_match_id is not null;

-- Tournaments made before events existed: one round-robin event each.
insert into tournament_events (tournament_id, name, format, scoring, points_for_win, slot_minutes, drawn_at)
select t.id, case when t.format = 'singles' then 'Singles' else 'Doubles' end, t.format, t.scoring,
       least(greatest(t.points_for_win, 1), 10), t.slot_minutes,
       case when exists (select 1 from matches m where m.tournament_id = t.id) then t.created_at end
from tournaments t
where exists (select 1 from tournament_pairs p where p.tournament_id = t.id and p.event_id is null)
  and not exists (select 1 from tournament_events e where e.tournament_id = t.id);
update tournament_pairs p set event_id = e.id
from tournament_events e
where p.event_id is null and e.tournament_id = p.tournament_id
  and e.id = (select min(x.id) from tournament_events x where x.tournament_id = p.tournament_id);
update matches m set event_id = p.event_id, stage = coalesce(m.stage, 'group')
from tournament_pairs p
where m.event_id is null and m.tournament_id = p.tournament_id and p.id in (m.pair_a_id, m.pair_b_id);

-- A match may only join a tournament of its own team.
create or replace function app_match_tournament_guard() returns trigger language plpgsql as $$
begin
    if new.tournament_id is not null and not exists (
        select 1 from tournaments t where t.id = new.tournament_id and t.team_id = new.team_id
    ) then
        raise exception 'This tournament belongs to another team.';
    end if;
    return new;
end;
$$;
drop trigger if exists match_tournament_guard on matches;
create trigger match_tournament_guard before insert or update of tournament_id, team_id on matches
    for each row when (new.tournament_id is not null) execute function app_match_tournament_guard();

-- Puts an entry (or null) on one side of a match that has not started,
-- together with its players.
create or replace function app_fill_match_slot(p_event_id bigint, p_match_id bigint, p_slot text, p_pair_id bigint)
returns void language plpgsql as $$
declare
    m matches%rowtype;
    v_pair tournament_pairs%rowtype;
begin
    select * into m from matches where match_id = p_match_id and event_id = p_event_id for update;
    if not found or p_slot not in ('A', 'B') then return; end if;
    if (case when p_slot = 'A' then m.pair_a_id else m.pair_b_id end) is not distinct from p_pair_id then return; end if;
    if m.status <> 'scheduled' then
        raise exception 'Match % depends on this result and has already started or finished. Remove its result first.', m.match_no;
    end if;
    if p_pair_id is not null then
        select * into v_pair from tournament_pairs where id = p_pair_id and event_id = p_event_id;
        if not found then raise exception 'This entry is not in the event.'; end if;
    end if;
    if p_slot = 'A' then update matches set pair_a_id = p_pair_id where match_id = p_match_id;
    else update matches set pair_b_id = p_pair_id where match_id = p_match_id; end if;
    delete from match_players where match_id = p_match_id and side = p_slot;
    if p_pair_id is not null then
        insert into match_players (match_id, player_id, display_name, side, role, is_tracked)
        values (p_match_id, v_pair.player1_id, v_pair.player1_name, p_slot,
                case when p_slot = 'A' then 'player' else 'opponent_1' end, p_slot = 'A');
        if v_pair.player2_name is not null then
            insert into match_players (match_id, player_id, display_name, side, role, is_tracked)
            values (p_match_id, v_pair.player2_id, v_pair.player2_name, p_slot,
                    case when p_slot = 'A' then 'partner' else 'opponent_2' end, p_slot = 'A');
        end if;
    end if;
end;
$$;

-- Knockout: the winner (and, before a third-place match, the loser) moves on as
-- soon as a result is saved, whichever screen saved it. Removing the result
-- takes them out again.
create or replace function app_match_advance() returns trigger language plpgsql as $$
declare
    v_winner bigint;
    v_loser bigint;
begin
    if new.status = 'completed' and new.final_result = 'win' then
        v_winner := new.pair_a_id; v_loser := new.pair_b_id;
    elsif new.status = 'completed' and new.final_result = 'loss' then
        v_winner := new.pair_b_id; v_loser := new.pair_a_id;
    end if;
    if new.next_match_id is not null then
        perform app_fill_match_slot(new.event_id, new.next_match_id, new.next_slot, v_winner);
    end if;
    if new.loser_next_match_id is not null then
        perform app_fill_match_slot(new.event_id, new.loser_next_match_id, new.loser_next_slot, v_loser);
    end if;
    return null;
end;
$$;
drop trigger if exists match_advance on matches;
create trigger match_advance after update of status, final_result on matches
    for each row when (new.next_match_id is not null or new.loser_next_match_id is not null)
    execute function app_match_advance();

-- Keeps tournaments.status in step with its matches.
create or replace function app_refresh_tournament_status(p_id bigint) returns void language sql as $$
    update tournaments t set status = s.status, updated_at = now()
    from (
        select case
            when count(*) filter (where status <> 'scheduled') = 0 then 'scheduled'
            when count(*) filter (where status <> 'completed') = 0
                 and not exists (
                     select 1 from tournament_events e where e.tournament_id = p_id
                       and exists (select 1 from tournament_pairs p where p.event_id = e.id and p.status = 'confirmed')
                       and not exists (select 1 from matches m where m.event_id = e.id)
                 ) then 'completed'
            else 'in_progress' end as status
        from matches where tournament_id = p_id
    ) s
    where t.id = p_id and t.status is distinct from s.status;
$$;
create or replace function app_match_status_changed() returns trigger language plpgsql as $$
begin
    if tg_op <> 'DELETE' and new.tournament_id is not null then
        perform app_refresh_tournament_status(new.tournament_id);
    end if;
    if tg_op <> 'INSERT' and old.tournament_id is not null
       and (tg_op = 'DELETE' or old.tournament_id is distinct from new.tournament_id) then
        perform app_refresh_tournament_status(old.tournament_id);
    end if;
    return null;
end;
$$;
drop trigger if exists match_status_changed on matches;
create trigger match_status_changed after insert or delete or update of status, tournament_id on matches
    for each row execute function app_match_status_changed();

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
-- Entries waiting for approval, declined or withdrawn before the draw, and all
-- contact details stay private.
create or replace function get_public_tournament(p_token uuid)
returns jsonb language sql stable as $$
    select jsonb_build_object(
        'tournament', jsonb_build_object(
            'id', t.id, 'name', t.name, 'event_date', t.event_date, 'end_date', t.end_date, 'location', t.location,
            'surface', t.surface, 'format', t.format, 'courts', t.courts, 'scoring', t.scoring,
            'points_for_win', t.points_for_win, 'status', t.status, 'notes', t.notes,
            'start_time', t.start_time, 'poster_url', t.poster_url, 'rules', t.rules,
            'prizes', t.prizes, 'organizer', t.organizer, 'contact', t.contact,
            'registration_open', t.registration_open, 'registration_deadline', t.registration_deadline,
            'registration_mode', t.registration_mode, 'registration_info', t.registration_info,
            'results_published_at', t.results_published_at
        ),
        'events', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', e.id, 'position', e.position, 'name', e.name, 'format', e.format, 'category', e.category,
                'draw_type', e.draw_type, 'settings', e.settings, 'scoring', e.scoring,
                'points_for_win', e.points_for_win, 'slot_minutes', e.slot_minutes, 'max_entries', e.max_entries,
                'fee', e.fee, 'eligibility', e.eligibility, 'drawn_at', e.drawn_at,
                'results', case when t.results_published_at is not null then e.results end
            ) order by e.position, e.id)
            from tournament_events e where e.tournament_id = t.id
        ), '[]'::jsonb),
        'pairs', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', p.id, 'seed', p.seed, 'event_id', p.event_id, 'status', p.status, 'group_no', p.group_no,
                'player1_id', p.player1_id, 'player1_name', p.player1_name,
                'player2_id', p.player2_id, 'player2_name', p.player2_name
            ) order by p.seed nulls last, p.id)
            from tournament_pairs p where p.tournament_id = t.id
              and (p.status in ('confirmed', 'waitlist')
                   or (p.status = 'withdrawn' and exists (select 1 from matches m where p.id in (m.pair_a_id, m.pair_b_id))))
        ), '[]'::jsonb),
        'matches', coalesce((
            select jsonb_agg(jsonb_build_object(
                'match_id', m.match_id, 'round_no', m.round_no, 'match_no', m.match_no,
                'match_date', m.match_date, 'scheduled_time', m.scheduled_time, 'court', m.court,
                'pair_a_id', m.pair_a_id, 'pair_b_id', m.pair_b_id,
                'status', m.status, 'final_result', m.final_result, 'score_line', m.score_line,
                'event_id', m.event_id, 'stage', m.stage, 'group_no', m.group_no,
                'bracket_round', m.bracket_round, 'bracket_pos', m.bracket_pos,
                'next_match_id', m.next_match_id, 'next_slot', m.next_slot,
                'loser_next_match_id', m.loser_next_match_id, 'loser_next_slot', m.loser_next_slot,
                'source_a', m.source_a, 'source_b', m.source_b, 'result_type', m.result_type,
                'started_at', m.started_at,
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

-- Matches entered before created_by existed: the log knows who saved them.
update matches m set created_by = l.user_id
from activity_log l
where m.created_by is null and m.tournament_id is null and l.user_id is not null
  and l.action = 'create' and l.entity = 'matches' and l.entity_id = m.match_id::text and l.team_id = m.team_id;

-- ---------------------------------------------------------------------
-- Deleted matches and players, kept 90 days so an admin can restore them
-- (server/src/trash.ts). Not exposed through /api/query.
-- ---------------------------------------------------------------------
create table if not exists deleted_items (
    id         bigint generated by default as identity primary key,
    team_id    uuid not null references teams(id) on delete cascade,
    kind       text not null check (kind in ('match', 'player')),
    label      text not null,
    data       jsonb not null,
    deleted_by uuid references app_users(id) on delete set null,
    deleted_at timestamptz not null default now()
);
create index if not exists deleted_items_team_idx on deleted_items (team_id, deleted_at desc);

-- ---------------------------------------------------------------------
-- What the other side says about a saved result (server/src/confirmations.ts).
-- result_key identifies the result the answer was about.
-- ---------------------------------------------------------------------
create table if not exists match_confirmations (
    match_id   bigint not null references matches(match_id) on delete cascade,
    user_id    uuid not null references app_users(id) on delete cascade,
    status     text not null check (status in ('confirmed', 'disputed')),
    note       text,
    result_key text not null,
    created_at timestamptz not null default now(),
    primary key (match_id, user_id)
);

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

-- ---------------------------------------------------------------------
-- Weekly club sessions and who is coming (server/src/sessions.ts).
-- Written only by the API; not exposed through /api/query. Dates and times are
-- the club's local time (NOTIFY_TIMEZONE).
-- ---------------------------------------------------------------------
create table if not exists session_series (
    id         bigint generated by default as identity primary key,
    team_id    uuid not null references teams(id) on delete cascade,
    title      text not null,
    weekday    integer not null check (weekday between 1 and 7), -- 1 = Monday
    start_time time not null,
    end_time   time not null,
    location   text,
    capacity   integer check (capacity > 0), -- null = no limit
    notes      text,
    starts_on  date not null,
    ends_on    date,
    active     boolean not null default true,
    created_by uuid references app_users(id) on delete set null,
    created_at timestamptz not null default now(),
    check (end_time > start_time)
);
create index if not exists session_series_team_idx on session_series (team_id);

-- One row per date, made a few weeks ahead. The details are copied, so past
-- sessions keep theirs when the series changes.
create table if not exists club_sessions (
    id            bigint generated by default as identity primary key,
    series_id     bigint not null references session_series(id) on delete cascade,
    team_id       uuid not null references teams(id) on delete cascade,
    session_date  date not null,
    title         text not null,
    start_time    time not null,
    end_time      time not null,
    location      text,
    capacity      integer,
    notes         text,
    cancelled_at  timestamptz,
    cancel_reason text,
    unique (series_id, session_date)
);
create index if not exists club_sessions_team_date_idx on club_sessions (team_id, session_date);

-- Who is on the waiting list is not stored: the first `capacity` people going
-- (by joined_at) have a spot, the rest wait.
create table if not exists session_rsvps (
    session_id bigint not null references club_sessions(id) on delete cascade,
    player_id  bigint not null references players(player_id) on delete cascade,
    status     text not null check (status in ('going', 'not_going')),
    joined_at  timestamptz not null default now(),
    primary key (session_id, player_id)
);
create index if not exists session_rsvps_player_idx on session_rsvps (player_id);

-- Attendance: when an admin marked the player as present; null = not (yet) there.
-- People who come without signing up get a row when they are marked.
alter table session_rsvps add column if not exists checked_in_at timestamptz;

-- Who plays whom, round by round (server/src/sessionRounds.ts).
-- games: [{ "court": 1, "a": [player ids], "b": [player ids] }]; resting: [player ids]
create table if not exists session_rounds (
    session_id bigint not null references club_sessions(id) on delete cascade,
    round_no   integer not null check (round_no > 0),
    courts     integer not null check (courts between 1 and 20),
    format     text not null check (format in ('singles', 'doubles')),
    mode       text not null check (mode in ('balanced', 'random')),
    games      jsonb not null,
    resting    jsonb not null default '[]'::jsonb,
    created_at timestamptz not null default now(),
    primary key (session_id, round_no)
);

-- ---------------------------------------------------------------------
-- Club fund: money in and out, and who has paid what they owe (server/src/fund.ts).
-- Written only by the API; not exposed through /api/query. Amounts are in cents.
-- Balance = income - expenses + paid charges.
-- ---------------------------------------------------------------------
create table if not exists fund_entries (
    id           bigint generated by default as identity primary key,
    team_id      uuid not null references teams(id) on delete cascade,
    kind         text not null check (kind in ('income', 'expense')),
    entry_date   date not null,
    amount_cents integer not null check (amount_cents > 0),
    description  text not null,
    recorded_by  uuid references app_users(id) on delete set null, -- who saved it last
    created_at   timestamptz not null default now()
);
create index if not exists fund_entries_team_idx on fund_entries (team_id, entry_date);

-- Something people are asked to pay for: a yearly fee, the courts of one evening
create table if not exists fund_dues (
    id         bigint generated by default as identity primary key,
    team_id    uuid not null references teams(id) on delete cascade,
    title      text not null,
    due_date   date,
    notes      text,
    created_by uuid references app_users(id) on delete set null,
    created_at timestamptz not null default now()
);
create index if not exists fund_dues_team_idx on fund_dues (team_id);

-- What each person owes for it. A deleted player's row stays, with the name, so
-- the balance keeps the money they paid.
create table if not exists fund_charges (
    id           bigint generated by default as identity primary key,
    dues_id      bigint not null references fund_dues(id) on delete cascade,
    player_id    bigint references players(player_id) on delete set null,
    player_name  text not null,
    amount_cents integer not null check (amount_cents > 0),
    paid_on      date, -- null = not paid
    recorded_by  uuid references app_users(id) on delete set null, -- who marked it as paid
    unique (dues_id, player_id)
);
create index if not exists fund_charges_player_idx on fund_charges (player_id);
