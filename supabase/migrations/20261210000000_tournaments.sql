-- =====================================================================
-- Round-robin tournaments per team
--   * tournaments       : one row per event (format, schedule settings,
--                         optional public share token)
--   * tournament_pairs  : fixed pairs (or single players) numbered 1..n
--   * matches           : gets tournament columns; every scheduled game of
--                         a tournament is a normal row in `matches`, so
--                         Elo, stats and match pages work unchanged
--   * get_public_tournament(token): read-only view for anyone holding the
--                         share link (no login)
--
-- Requires 20261209000000_elo_rankings.sql (uses elo_is_team_member).
-- Run once in the Supabase SQL editor. It is idempotent.
-- =====================================================================

-- ---------------------------------------------------------------------
-- tournaments
-- ---------------------------------------------------------------------
create table if not exists public.tournaments (
    id               bigint generated always as identity primary key,
    team_id          uuid not null references public.teams(id) on delete cascade,
    name             text not null,
    event_date       date not null,
    location         text,
    surface          text not null default 'hard',
    format           text not null default 'doubles' check (format in ('singles', 'doubles')),
    courts           integer not null default 1 check (courts between 1 and 20),
    start_time       time,
    slot_minutes     integer not null default 30 check (slot_minutes between 5 and 240),
    -- scoring: { "sets": 1, "games": 6, "tiebreakAt": 6, "noAd": true, "matchTiebreak": false }
    scoring          jsonb not null default '{}'::jsonb,
    points_for_win   integer not null default 1,
    status           text not null default 'scheduled' check (status in ('scheduled', 'in_progress', 'completed')),
    public_token     uuid unique,
    notes            text,
    created_by       uuid references auth.users(id) on delete set null,
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now()
);

create index if not exists tournaments_team_idx on public.tournaments (team_id, event_date desc);

-- ---------------------------------------------------------------------
-- tournament_pairs
-- ---------------------------------------------------------------------
create table if not exists public.tournament_pairs (
    id             bigint generated always as identity primary key,
    tournament_id  bigint not null references public.tournaments(id) on delete cascade,
    seed           integer not null,
    player1_id     bigint references public.players(player_id) on delete set null,
    player1_name   text not null,
    player2_id     bigint references public.players(player_id) on delete set null,
    player2_name   text,
    unique (tournament_id, seed)
);

create index if not exists tournament_pairs_tournament_idx on public.tournament_pairs (tournament_id);

-- ---------------------------------------------------------------------
-- matches: tournament columns
-- ---------------------------------------------------------------------
alter table public.matches add column if not exists tournament_id  bigint references public.tournaments(id) on delete cascade;
alter table public.matches add column if not exists round_no       integer;
alter table public.matches add column if not exists match_no       integer;
alter table public.matches add column if not exists scheduled_time time;
alter table public.matches add column if not exists court          text;
alter table public.matches add column if not exists pair_a_id      bigint references public.tournament_pairs(id) on delete set null;
alter table public.matches add column if not exists pair_b_id      bigint references public.tournament_pairs(id) on delete set null;

create index if not exists matches_tournament_idx on public.matches (tournament_id, match_no);

-- ---------------------------------------------------------------------
-- RLS: approved team members manage their team's tournaments
-- ---------------------------------------------------------------------
alter table public.tournaments      enable row level security;
alter table public.tournament_pairs enable row level security;

drop policy if exists "tournaments: members read"   on public.tournaments;
drop policy if exists "tournaments: members insert" on public.tournaments;
drop policy if exists "tournaments: members update" on public.tournaments;
drop policy if exists "tournaments: members delete" on public.tournaments;

create policy "tournaments: members read" on public.tournaments
    for select using (public.elo_is_team_member(team_id));
create policy "tournaments: members insert" on public.tournaments
    for insert with check (public.elo_is_team_member(team_id));
create policy "tournaments: members update" on public.tournaments
    for update using (public.elo_is_team_member(team_id))
    with check (public.elo_is_team_member(team_id));
create policy "tournaments: members delete" on public.tournaments
    for delete using (public.elo_is_team_member(team_id));

create or replace function public.tournament_team_id(p_tournament_id bigint)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
    select team_id from public.tournaments where id = p_tournament_id;
$$;

drop policy if exists "tournament pairs: members read"   on public.tournament_pairs;
drop policy if exists "tournament pairs: members insert" on public.tournament_pairs;
drop policy if exists "tournament pairs: members update" on public.tournament_pairs;
drop policy if exists "tournament pairs: members delete" on public.tournament_pairs;

create policy "tournament pairs: members read" on public.tournament_pairs
    for select using (public.elo_is_team_member(public.tournament_team_id(tournament_id)));
create policy "tournament pairs: members insert" on public.tournament_pairs
    for insert with check (public.elo_is_team_member(public.tournament_team_id(tournament_id)));
create policy "tournament pairs: members update" on public.tournament_pairs
    for update using (public.elo_is_team_member(public.tournament_team_id(tournament_id)))
    with check (public.elo_is_team_member(public.tournament_team_id(tournament_id)));
create policy "tournament pairs: members delete" on public.tournament_pairs
    for delete using (public.elo_is_team_member(public.tournament_team_id(tournament_id)));

-- ---------------------------------------------------------------------
-- Public read-only view by share token (works for anon users).
-- Returns only what the public page shows: names, schedule, scores.
-- ---------------------------------------------------------------------
create or replace function public.get_public_tournament(p_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
    select jsonb_build_object(
        'tournament', jsonb_build_object(
            'id', t.id,
            'name', t.name,
            'event_date', t.event_date,
            'location', t.location,
            'surface', t.surface,
            'format', t.format,
            'courts', t.courts,
            'scoring', t.scoring,
            'points_for_win', t.points_for_win,
            'status', t.status,
            'notes', t.notes
        ),
        'pairs', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', p.id, 'seed', p.seed,
                'player1_id', p.player1_id, 'player1_name', p.player1_name,
                'player2_id', p.player2_id, 'player2_name', p.player2_name
            ) order by p.seed)
            from public.tournament_pairs p
            where p.tournament_id = t.id
        ), '[]'::jsonb),
        'matches', coalesce((
            select jsonb_agg(jsonb_build_object(
                'match_id', m.match_id,
                'round_no', m.round_no,
                'match_no', m.match_no,
                'scheduled_time', m.scheduled_time,
                'court', m.court,
                'pair_a_id', m.pair_a_id,
                'pair_b_id', m.pair_b_id,
                'status', m.status,
                'final_result', m.final_result,
                'score_line', m.score_line,
                'sets', coalesce((
                    select jsonb_agg(jsonb_build_object(
                        'set_number', s.set_number,
                        'games_side_a', s.games_side_a,
                        'games_side_b', s.games_side_b,
                        'tiebreak_score', s.tiebreak_score
                    ) order by s.set_number)
                    from public.sets s
                    where s.match_id = m.match_id
                ), '[]'::jsonb)
            ) order by m.match_no)
            from public.matches m
            where m.tournament_id = t.id
        ), '[]'::jsonb)
    )
    from public.tournaments t
    where t.public_token = p_token;
$$;

grant execute on function public.get_public_tournament(uuid) to anon, authenticated;
grant execute on function public.tournament_team_id(bigint) to authenticated;
