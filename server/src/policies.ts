/**
 * Table registry and access rules. This replaces Supabase row-level security:
 * every query the API runs is limited by these SQL conditions.
 *
 * A rule is a SQL boolean expression over the row alias `a` and the current
 * user id placeholder `U` (both substituted by the query builder).
 *   read   : which rows the user can see (also applied to embedded rows)
 *   insert : checked on every row after INSERT/UPSERT (inside the transaction)
 *   modify : filters UPDATE/DELETE, and is re-checked on rows after UPDATE
 */

export interface Relation {
    target: string;
    kind: 'many' | 'one';
    /** column on the parent table */
    parentCol: string;
    /** column on the target table */
    targetCol: string;
}

export interface TableDef {
    pk: string;
    read: string;
    insert: string;
    modify: string;
    relations: Record<string, Relation>;
}

const member = (teamExpr: string) => `app_is_member(${teamExpr}, U)`;
const admin = (teamExpr: string) => `app_is_admin(${teamExpr}, U)`;

const teamScoped = member('a.team_id');
const viaMatch = `exists (select 1 from matches m where m.match_id = a.match_id and ${member('m.team_id')})`;
const viaSet = `exists (select 1 from sets s join matches m on m.match_id = s.match_id where s.set_id = a.set_id and ${member('m.team_id')})`;
const viaTournament = `exists (select 1 from tournaments t where t.id = a.tournament_id and ${member('t.team_id')})`;

const statsRelations = {};

// Admin of the row's team through ANOTHER membership row. A team_members row
// must never grant rights to itself (e.g. inserting yourself as admin).
const adminElsewhere = `exists (select 1 from team_members x
    where x.team_id = a.team_id and x.user_id = U and x.id <> a.id
      and x.status = 'approved' and x.role = 'admin' and coalesce(x.is_active, true))`;

export const TABLES: Record<string, TableDef> = {
    teams: {
        pk: 'id',
        read: 'true',
        insert: 'a.created_by = U',
        modify: admin('a.id'),
        relations: {},
    },
    profiles: {
        pk: 'id',
        read: `a.id = U or exists (select 1 from team_members tm where tm.user_id = a.id and ${member('tm.team_id')})`,
        insert: 'a.id = U',
        modify: 'a.id = U',
        relations: {},
    },
    team_members: {
        pk: 'id',
        read: `a.user_id = U or ${member('a.team_id')}`,
        insert: `(a.user_id = U and a.role = 'member' and a.status = 'pending')
            or (a.user_id = U and a.role = 'admin' and a.status = 'approved'
                and exists (select 1 from teams t where t.id = a.team_id and t.created_by = U)
                and not exists (select 1 from team_members o where o.team_id = a.team_id and o.id <> a.id))
            or ${adminElsewhere}`,
        // Admins manage their team; a user may only cancel (delete) their own pending request.
        modify: `${adminElsewhere} or (a.user_id = U and a.status = 'pending' and a.role = 'member')`,
        relations: {
            teams: { target: 'teams', kind: 'one', parentCol: 'team_id', targetCol: 'id' },
            profiles: { target: 'profiles', kind: 'one', parentCol: 'user_id', targetCol: 'id' },
        },
    },
    players: {
        pk: 'player_id',
        read: teamScoped,
        insert: teamScoped,
        modify: teamScoped,
        relations: {},
    },
    matches: {
        pk: 'match_id',
        read: teamScoped,
        insert: teamScoped,
        modify: teamScoped,
        relations: {
            match_players: { target: 'match_players', kind: 'many', parentCol: 'match_id', targetCol: 'match_id' },
            sets: { target: 'sets', kind: 'many', parentCol: 'match_id', targetCol: 'match_id' },
        },
    },
    match_players: {
        pk: 'match_player_id',
        read: viaMatch,
        insert: viaMatch,
        modify: viaMatch,
        relations: {
            players: { target: 'players', kind: 'one', parentCol: 'player_id', targetCol: 'player_id' },
        },
    },
    sets: {
        pk: 'set_id',
        read: viaMatch,
        insert: viaMatch,
        modify: viaMatch,
        relations: {
            set_player_tech_stats: { target: 'set_player_tech_stats', kind: 'many', parentCol: 'set_id', targetCol: 'set_id' },
            set_player_tactical_stats: { target: 'set_player_tactical_stats', kind: 'many', parentCol: 'set_id', targetCol: 'set_id' },
            set_player_physical_mental_stats: { target: 'set_player_physical_mental_stats', kind: 'many', parentCol: 'set_id', targetCol: 'set_id' },
        },
    },
    set_player_tech_stats: { pk: 'set_player_tech_id', read: viaSet, insert: viaSet, modify: viaSet, relations: statsRelations },
    set_player_tactical_stats: { pk: 'set_player_tactical_id', read: viaSet, insert: viaSet, modify: viaSet, relations: statsRelations },
    set_player_physical_mental_stats: { pk: 'set_player_pm_id', read: viaSet, insert: viaSet, modify: viaSet, relations: statsRelations },
    tournaments: {
        pk: 'id',
        read: teamScoped,
        insert: teamScoped,
        modify: teamScoped,
        relations: {
            tournament_pairs: { target: 'tournament_pairs', kind: 'many', parentCol: 'id', targetCol: 'tournament_id' },
            matches: { target: 'matches', kind: 'many', parentCol: 'id', targetCol: 'tournament_id' },
        },
    },
    tournament_pairs: {
        pk: 'id',
        read: viaTournament,
        insert: viaTournament,
        modify: viaTournament,
        relations: {},
    },
    team_elo_settings: {
        pk: 'team_id',
        read: teamScoped,
        insert: admin('a.team_id'),
        modify: admin('a.team_id'),
        relations: {},
    },
    rating_history: {
        pk: 'id',
        read: teamScoped,
        insert: teamScoped,
        modify: teamScoped,
        relations: {},
    },
};

/**
 * Finds the relation for an embed. `name` is either a relation name
 * (`match_players(...)`) or a foreign-key column (`players:player_id(...)`).
 */
export function findRelation(table: string, name: string): Relation | null {
    const def = TABLES[table];
    if (!def) return null;
    if (def.relations[name]) return def.relations[name];
    const byFk = Object.values(def.relations).find(r => r.kind === 'one' && r.parentCol === name);
    return byFk ?? null;
}
