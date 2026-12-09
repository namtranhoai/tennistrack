-- =====================================================================
-- Elo rankings per team
--   * team_elo_settings : Elo rules per team (editable by team admins)
--   * rating_history    : one row per rated player per completed match
--                         (+ inactivity decay rows). Fully rebuilt by the
--                         app after each completed / edited / deleted match.
--   * replace_team_rating_history(): atomic rebuild used by the app
--
-- Run this once in the Supabase SQL editor. It is idempotent.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Helper functions for RLS (SECURITY DEFINER so they can read
-- team_members even when team_members itself has RLS)
-- ---------------------------------------------------------------------
create or replace function public.elo_is_team_member(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1
        from public.team_members tm
        where tm.team_id = p_team_id
          and tm.user_id = auth.uid()
          and tm.status = 'approved'
          and coalesce(tm.is_active, true)
    );
$$;

create or replace function public.elo_is_team_admin(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1
        from public.team_members tm
        where tm.team_id = p_team_id
          and tm.user_id = auth.uid()
          and tm.status = 'approved'
          and tm.role = 'admin'
          and coalesce(tm.is_active, true)
    );
$$;

-- ---------------------------------------------------------------------
-- team_elo_settings
-- ---------------------------------------------------------------------
create table if not exists public.team_elo_settings (
    team_id    uuid primary key references public.teams(id) on delete cascade,
    rules      jsonb not null default '{}'::jsonb,
    updated_at timestamptz not null default now(),
    updated_by uuid references auth.users(id) on delete set null
);

alter table public.team_elo_settings enable row level security;

drop policy if exists "elo settings: members read"   on public.team_elo_settings;
drop policy if exists "elo settings: admins insert"  on public.team_elo_settings;
drop policy if exists "elo settings: admins update"  on public.team_elo_settings;
drop policy if exists "elo settings: admins delete"  on public.team_elo_settings;

create policy "elo settings: members read" on public.team_elo_settings
    for select using (public.elo_is_team_member(team_id));
create policy "elo settings: admins insert" on public.team_elo_settings
    for insert with check (public.elo_is_team_admin(team_id));
create policy "elo settings: admins update" on public.team_elo_settings
    for update using (public.elo_is_team_admin(team_id))
    with check (public.elo_is_team_admin(team_id));
create policy "elo settings: admins delete" on public.team_elo_settings
    for delete using (public.elo_is_team_admin(team_id));

-- ---------------------------------------------------------------------
-- rating_history
-- ---------------------------------------------------------------------
create table if not exists public.rating_history (
    id            bigint generated always as identity primary key,
    team_id       uuid    not null references public.teams(id) on delete cascade,
    player_id     bigint  not null references public.players(player_id) on delete cascade,
    match_id      bigint  references public.matches(match_id) on delete cascade,
    seq           integer not null,               -- global order inside the team rebuild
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

create index if not exists rating_history_team_seq_idx    on public.rating_history (team_id, seq);
create index if not exists rating_history_team_player_idx on public.rating_history (team_id, player_id, seq);
create index if not exists rating_history_match_idx       on public.rating_history (match_id);

alter table public.rating_history enable row level security;

drop policy if exists "rating history: members read"   on public.rating_history;
drop policy if exists "rating history: members insert" on public.rating_history;
drop policy if exists "rating history: members delete" on public.rating_history;

-- Any approved member can record matches, so any approved member may rebuild ratings.
create policy "rating history: members read" on public.rating_history
    for select using (public.elo_is_team_member(team_id));
create policy "rating history: members insert" on public.rating_history
    for insert with check (public.elo_is_team_member(team_id));
create policy "rating history: members delete" on public.rating_history
    for delete using (public.elo_is_team_member(team_id));
-- No update policy: rows are only ever rebuilt (delete + insert).

-- ---------------------------------------------------------------------
-- Atomic rebuild: delete the team's history and insert the new rows in
-- one transaction. SECURITY INVOKER, so the RLS policies above apply.
-- p_rows: json array of objects with the rating_history columns
-- (without id / team_id / created_at).
-- ---------------------------------------------------------------------
create or replace function public.replace_team_rating_history(p_team_id uuid, p_rows jsonb)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
    v_count integer;
begin
    if not public.elo_is_team_member(p_team_id) then
        raise exception 'Not a member of this team';
    end if;

    delete from public.rating_history where team_id = p_team_id;

    insert into public.rating_history (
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

grant execute on function public.replace_team_rating_history(uuid, jsonb) to authenticated;
grant execute on function public.elo_is_team_member(uuid) to authenticated;
grant execute on function public.elo_is_team_admin(uuid) to authenticated;
