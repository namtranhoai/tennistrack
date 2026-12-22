/**
 * Table registry and access rules (the API's row-level security):
 * every query the API runs is limited by these SQL conditions.
 *
 * A rule is a SQL boolean expression over the row alias `a` and the current
 * user id placeholder `U` (both substituted by the query builder).
 *   read   : which rows the user can see (also applied to embedded rows)
 *   insert : checked on every row after INSERT/UPSERT (inside the transaction)
 *   modify : filters UPDATE/DELETE, and is re-checked on rows after UPDATE
 *   remove : filters DELETE instead of modify, where fewer people may delete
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
    remove?: string;
    relations: Record<string, Relation>;
}

const member = (teamExpr: string) => `app_is_member(${teamExpr}, U)`;
const admin = (teamExpr: string) => `app_is_admin(${teamExpr}, U)`;
// Admins and members write team data; viewers only read it.
const editor = (teamExpr: string) => `app_can_edit(${teamExpr}, U)`;

type TeamCheck = (teamExpr: string) => string;
const teamScopedBy = (f: TeamCheck) => f('a.team_id');
// Members change the matches they entered themselves. Tournament matches are run
// by several people, so every editor can change those.
const matchEditor = (m: string) =>
    `(${admin(`${m}.team_id`)} or (${editor(`${m}.team_id`)} and (${m}.created_by = U or ${m}.tournament_id is not null)))`;
const viaMatchIf = (cond: string) => `exists (select 1 from matches m where m.match_id = a.match_id and ${cond})`;
const viaSetIf = (cond: string) =>
    `exists (select 1 from sets s join matches m on m.match_id = s.match_id where s.set_id = a.set_id and ${cond})`;
const viaTournamentBy = (f: TeamCheck) => `exists (select 1 from tournaments t where t.id = a.tournament_id and ${f('t.team_id')})`;

/** read for every approved member, insert/modify only for editors */
const rules = (by: (f: TeamCheck) => string) => ({ read: by(member), insert: by(editor), modify: by(editor) });
const teamScoped = rules(teamScopedBy);
const viaMatch = { read: viaMatchIf(member('m.team_id')), insert: viaMatchIf(matchEditor('m')), modify: viaMatchIf(matchEditor('m')) };
const viaSet = { read: viaSetIf(member('m.team_id')), insert: viaSetIf(matchEditor('m')), modify: viaSetIf(matchEditor('m')) };
const viaTournament = rules(viaTournamentBy);

const statsRelations = {};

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
        // Users only create their own rows here: a join request, or the first admin
        // row of a team they just created. Admins manage members through the
        // /api/teams/:teamId/members routes (server/src/team.ts), never by raw writes,
        // so an admin cannot attach someone else's account or change user_id.
        insert: `(a.user_id = U and a.role = 'member' and a.status = 'pending')
            or (a.user_id = U and a.role = 'admin' and a.status = 'approved'
                and exists (select 1 from teams t where t.id = a.team_id and t.created_by = U)
                and not exists (select 1 from team_members o where o.team_id = a.team_id and o.id <> a.id))`,
        // A user may only cancel (delete) their own pending request.
        modify: `a.user_id = U and a.status = 'pending' and a.role = 'member'`,
        relations: {
            teams: { target: 'teams', kind: 'one', parentCol: 'team_id', targetCol: 'id' },
            profiles: { target: 'profiles', kind: 'one', parentCol: 'user_id', targetCol: 'id' },
        },
    },
    players: {
        pk: 'player_id',
        ...teamScoped,
        remove: admin('a.team_id'),
        relations: {},
    },
    matches: {
        pk: 'match_id',
        ...teamScoped,
        modify: matchEditor('a'),
        // A redraw replaces tournament matches; any other match only an admin deletes
        remove: `(${admin('a.team_id')} or (${editor('a.team_id')} and a.tournament_id is not null))`,
        relations: {
            match_players: { target: 'match_players', kind: 'many', parentCol: 'match_id', targetCol: 'match_id' },
            sets: { target: 'sets', kind: 'many', parentCol: 'match_id', targetCol: 'match_id' },
        },
    },
    match_players: {
        pk: 'match_player_id',
        ...viaMatch,
        relations: {
            players: { target: 'players', kind: 'one', parentCol: 'player_id', targetCol: 'player_id' },
        },
    },
    sets: {
        pk: 'set_id',
        ...viaMatch,
        relations: {
            set_player_tech_stats: { target: 'set_player_tech_stats', kind: 'many', parentCol: 'set_id', targetCol: 'set_id' },
            set_player_tactical_stats: { target: 'set_player_tactical_stats', kind: 'many', parentCol: 'set_id', targetCol: 'set_id' },
            set_player_physical_mental_stats: { target: 'set_player_physical_mental_stats', kind: 'many', parentCol: 'set_id', targetCol: 'set_id' },
        },
    },
    set_player_tech_stats: { pk: 'set_player_tech_id', ...viaSet, relations: statsRelations },
    set_player_tactical_stats: { pk: 'set_player_tactical_id', ...viaSet, relations: statsRelations },
    set_player_physical_mental_stats: { pk: 'set_player_pm_id', ...viaSet, relations: statsRelations },
    tournaments: {
        pk: 'id',
        ...teamScoped,
        remove: `(${admin('a.team_id')} or (${editor('a.team_id')} and a.created_by = U))`,
        relations: {
            tournament_events: { target: 'tournament_events', kind: 'many', parentCol: 'id', targetCol: 'tournament_id' },
            tournament_pairs: { target: 'tournament_pairs', kind: 'many', parentCol: 'id', targetCol: 'tournament_id' },
            matches: { target: 'matches', kind: 'many', parentCol: 'id', targetCol: 'tournament_id' },
        },
    },
    // Contact details (tournament_entry_contacts) are left out on purpose: only
    // server/src/tournaments.ts serves them, to editors.
    tournament_events: {
        pk: 'id',
        ...viaTournament,
        relations: {},
    },
    tournament_pairs: {
        pk: 'id',
        ...viaTournament,
        relations: {},
    },
    team_elo_settings: {
        pk: 'team_id',
        read: teamScoped.read,
        insert: admin('a.team_id'),
        modify: admin('a.team_id'),
        relations: {},
    },
    // Written by server/src/ratings.ts only
    rating_history: {
        pk: 'id',
        read: teamScoped.read,
        insert: 'false',
        modify: 'false',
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
