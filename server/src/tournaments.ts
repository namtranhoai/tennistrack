/**
 * Running a tournament: registration, draws, schedule, court calls, results
 * and publishing. Everything here needs several rows to change together (or a
 * visitor without an account), so it does not go through /api/query.
 *
 * Public (no login; the tournament's public link must be on):
 *   POST   /api/public/tournaments/:token/register      sign up for an event
 *   GET    /api/public/entries/:manageToken             the entry behind a private link
 *   POST   /api/public/entries/:manageToken/withdraw
 * Team members (viewers too):
 *   POST   /api/tournaments/:id/register                sign up yourself (or your pair)
 *   GET    /api/tournaments/:id/my-entries
 * Editors (admins and members):
 *   GET    /api/tournaments/:id/contacts                phone / email / note of every entry
 *   POST   /api/tournaments/:id/entries                 add an entry
 *   PATCH  /api/tournaments/:id/entries/:pairId         status, paid, checked in, contact
 *   POST   /api/tournaments/:id/entries/:pairId/merge   two people without partners become a pair
 *   PUT    /api/tournaments/:id/events/:eventId/draw    save a draw (replaces an unplayed one)
 *   DELETE /api/tournaments/:id/events/:eventId/draw
 *   PUT    /api/tournaments/:id/events/:eventId/slots   put group places into the bracket
 *   PUT    /api/tournaments/:id/schedule                times and courts of many matches
 *   PUT    /api/tournaments/:id/matches/:matchId/result
 *   DELETE /api/tournaments/:id/matches/:matchId/result
 *   POST   /api/tournaments/:id/matches/:matchId/call   send to a court (or back to the queue)
 *   POST   /api/tournaments/:id/publish                 official results; { results: null } takes them back
 *
 * Draws and schedules are worked out in the browser (src/lib/tournament), where
 * the organiser previews them. The server checks and stores them.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool } from './db.js';
import { ApiError } from './query.js';
import { requireUser } from './auth.js';
import { logActivity } from './activity.js';
import { notifyEntry, notifyMatchCalled, notifyResultsPublished, queueJob, MATCH_DELAY_SECONDS } from './notifyEvents.js';
import { sendEntryEmail } from './entryMail.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d(:\d{2})?$/;
const STATUSES = ['pending', 'confirmed', 'waitlist', 'withdrawn', 'declined'] as const;
type EntryStatus = (typeof STATUSES)[number];

type Body = Record<string, unknown>;

// ---------------------------------------------------------------------
// Input helpers
// ---------------------------------------------------------------------
function idOf(v: unknown, what: string): number {
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n <= 0) throw new ApiError(400, `Invalid ${what}`);
    return n;
}
function param(request: FastifyRequest, name: string): string {
    return (request.params as Record<string, string>)[name] ?? '';
}
function bodyOf(request: FastifyRequest): Body {
    const b = request.body;
    return b && typeof b === 'object' && !Array.isArray(b) ? (b as Body) : {};
}
function text(v: unknown, max: number, label: string): string | null {
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string') throw new ApiError(400, `${label} must be text`);
    const s = v.trim().replace(/[ \t]+/g, ' ');
    if (s.length > max) throw new ApiError(400, `${label} is too long`);
    return s || null;
}
function emailOf(v: unknown): string | null {
    const s = text(v, 200, 'Email');
    if (s && !/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(s)) throw new ApiError(400, 'This email address does not look right');
    return s;
}
function listOf(v: unknown, label: string, max: number): Body[] {
    if (!Array.isArray(v) || v.length > max || v.some(x => !x || typeof x !== 'object')) throw new ApiError(400, `Invalid ${label}`);
    return v as Body[];
}
const optInt = (v: unknown, label: string): number | null => {
    if (v === undefined || v === null) return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 10000) throw new ApiError(400, `Invalid ${label}`);
    return n;
};
function optPattern(v: unknown, re: RegExp, label: string): string | null {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string' || !re.test(v)) throw new ApiError(400, `Invalid ${label}`);
    return v;
}
const slotOf = (v: unknown): 'A' | 'B' => {
    if (v !== 'A' && v !== 'B') throw new ApiError(400, 'Invalid side');
    return v;
};

async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await pool.connect();
    try {
        await c.query('begin');
        const out = await fn(c);
        await c.query('commit');
        return out;
    } catch (err) {
        await c.query('rollback');
        throw err;
    } finally {
        c.release();
    }
}

// ---------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------
interface TournamentRow {
    id: number;
    team_id: string;
    name: string;
    event_date: string;
    location: string | null;
    surface: string;
    created_by: string | null;
    public_token: string | null;
    registration_open: boolean;
    registration_deadline: Date | null;
    registration_mode: 'auto' | 'manual';
}
const T_COLS = `t.id, t.team_id, t.name, to_char(t.event_date, 'YYYY-MM-DD') as event_date, t.location, t.surface, t.created_by,
    t.public_token, t.registration_open, t.registration_deadline, t.registration_mode`;
const toTournament = (r: TournamentRow): TournamentRow => ({ ...r, id: Number(r.id) });

/** The tournament, for an approved member of its team (404 otherwise, so ids don't leak). */
async function access(request: FastifyRequest, need: 'member' | 'editor') {
    const userId = await requireUser(request);
    const id = idOf(param(request, 'id'), 'tournament');
    const { rows } = await pool.query(
        `select ${T_COLS}, app_is_member(t.team_id, $2::uuid) as is_member, app_can_edit(t.team_id, $2::uuid) as can_edit
         from tournaments t where t.id = $1`,
        [id, userId]
    );
    if (!rows[0]?.is_member) throw new ApiError(404, 'Tournament not found', 'not_found');
    if (need === 'editor' && !rows[0].can_edit) throw new ApiError(403, "You cannot change this team's data", '42501');
    return { userId, t: toTournament(rows[0]) };
}

interface EventRow {
    id: number;
    name: string;
    format: 'singles' | 'doubles';
    max_entries: number | null;
    drawn_at: Date | null;
}
/** Locks the event, so two registrations never take the same last place. */
async function lockEvent(c: PoolClient, tournamentId: number, eventId: number): Promise<EventRow> {
    const { rows } = await c.query(
        'select id, name, format, max_entries, drawn_at from tournament_events where id = $1 and tournament_id = $2 for update',
        [eventId, tournamentId]
    );
    if (!rows[0]) throw new ApiError(404, 'Event not found', 'not_found');
    return { ...rows[0], id: Number(rows[0].id) };
}

// ---------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------
interface Person {
    id: number | null;
    name: string;
}

/** A person from { id, name }: a team player (id, name from the database) or a typed name. */
async function personOf(c: PoolClient, teamId: string, raw: unknown, allowIds: boolean): Promise<Person | null> {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Body;
    if (allowIds && r.id !== undefined && r.id !== null) {
        const { rows } = await c.query('select player_id, full_name from players where player_id = $1 and team_id = $2', [idOf(r.id, 'player'), teamId]);
        if (!rows[0]) throw new ApiError(400, 'This player is not on the team');
        return { id: Number(rows[0].player_id), name: rows[0].full_name };
    }
    const name = text(typeof r.name === 'string' ? r.name.replace(/\s+/g, ' ') : r.name, 80, 'Name');
    if (!name) return null;
    if (name.length < 2) throw new ApiError(400, 'Enter the full name');
    return { id: null, name };
}

async function assertNotEntered(c: PoolClient, eventId: number, people: Person[], exceptPair?: number) {
    if (people.length === 2) {
        const [a, b] = people;
        if ((a.id && a.id === b.id) || a.name.toLowerCase() === b.name.toLowerCase()) throw new ApiError(400, 'A pair needs two different players');
    }
    for (const p of people) {
        const { rows } = await c.query(
            `select 1 from tournament_pairs where event_id = $1 and status in ('pending', 'confirmed', 'waitlist') and id is distinct from $4
               and ($2::bigint in (player1_id, player2_id) or lower($3) in (lower(player1_name), lower(player2_name))) limit 1`,
            [eventId, p.id, p.name, exceptPair ?? null]
        );
        if (rows.length) throw new ApiError(409, `${p.name} is already entered in this event`, 'duplicate');
    }
}

async function confirmedCount(c: PoolClient, eventId: number): Promise<number> {
    const { rows } = await c.query("select count(*)::int as n from tournament_pairs where event_id = $1 and status = 'confirmed'", [eventId]);
    return rows[0].n;
}

async function insertEntry(
    c: PoolClient,
    t: TournamentRow,
    ev: EventRow,
    e: { people: Person[]; status: EntryStatus; email: string | null; phone: string | null; note: string | null; userId: string | null }
): Promise<{ pairId: number; manageToken: string }> {
    const [a, b] = e.people;
    const { rows } = await c.query(
        `insert into tournament_pairs (tournament_id, event_id, seed, player1_id, player1_name, player2_id, player2_name, status)
         values ($1, $2, (select coalesce(max(seed), 0) + 1 from tournament_pairs where event_id = $2), $3, $4, $5, $6, $7) returning id`,
        [t.id, ev.id, a.id, a.name, b?.id ?? null, b?.name ?? null, e.status]
    );
    const pairId = Number(rows[0].id);
    const manageToken = randomUUID();
    await c.query(
        'insert into tournament_entry_contacts (pair_id, email, phone, note, user_id, manage_token) values ($1, $2, $3, $4, $5, $6)',
        [pairId, e.email, e.phone, e.note, e.userId, manageToken]
    );
    return { pairId, manageToken };
}

function assertRegistrationOpen(t: TournamentRow) {
    if (!t.registration_open) throw new ApiError(400, 'Registration is closed', 'closed');
    if (t.registration_deadline && t.registration_deadline.getTime() < Date.now()) throw new ApiError(400, 'The registration deadline has passed', 'closed');
}

/** Someone signs up (from the public page or in the app). */
async function register(request: FastifyRequest, t: TournamentRow, userId: string | null) {
    assertRegistrationOpen(t);
    const body = bodyOf(request);
    const eventId = idOf(body.event_id, 'event');
    const email = emailOf(body.email);
    const phone = text(body.phone, 50, 'Phone');
    const note = text(body.note, 500, 'Note');
    if (!userId && !email && !phone) throw new ApiError(400, 'Leave a phone number or an email so the organiser can reach you');

    const result = await tx(async c => {
        const ev = await lockEvent(c, t.id, eventId);
        if (ev.drawn_at) throw new ApiError(400, 'The draw of this event is already made', 'closed');
        let me: Person | null = null;
        if (userId) {
            const { rows } = await c.query('select player_id, full_name from players where team_id = $1 and user_id = $2', [t.team_id, userId]);
            if (rows[0]) me = { id: Number(rows[0].player_id), name: rows[0].full_name };
        }
        // Visitors cannot attach themselves to a team player: the organiser links them.
        me ??= await personOf(c, t.team_id, body.player1, false);
        if (!me) throw new ApiError(400, 'Enter your name');
        const partner = ev.format === 'doubles' ? await personOf(c, t.team_id, body.player2, !!userId) : null;
        const people = partner ? [me, partner] : [me];
        await assertNotEntered(c, ev.id, people);

        const incomplete = ev.format === 'doubles' && !partner;
        const full = ev.max_entries != null && (await confirmedCount(c, ev.id)) >= ev.max_entries;
        const status: EntryStatus = t.registration_mode === 'manual' || incomplete ? 'pending' : full ? 'waitlist' : 'confirmed';
        const created = await insertEntry(c, t, ev, { people, status, email, phone, note, userId });
        return { ...created, status, eventName: ev.name, names: people.map(p => p.name).join(' & ') };
    });

    void logActivity(request, { userId, action: 'entry.register', entity: 'tournaments', entityId: String(t.id), teamId: t.team_id, details: { event: result.eventName, status: result.status } });
    void notifyEntry(t.id, result.pairId, 'new');
    void sendEntryEmail(result.pairId, 'received');
    return { data: { pair_id: result.pairId, status: result.status, manage_token: result.manageToken } };
}

/** First on the waiting list gets a place that became free (automatic mode, before the draw). */
async function promoteWaitlist(c: PoolClient, t: TournamentRow, eventId: number): Promise<number[]> {
    if (t.registration_mode !== 'auto') return [];
    const ev = await lockEvent(c, t.id, eventId);
    if (ev.drawn_at || ev.max_entries == null) return [];
    const free = ev.max_entries - (await confirmedCount(c, eventId));
    if (free <= 0) return [];
    const { rows } = await c.query(
        `update tournament_pairs set status = 'confirmed' where id in (
             select id from tournament_pairs where event_id = $1 and status = 'waitlist' order by created_at, id limit $2
         ) returning id`,
        [eventId, free]
    );
    return rows.map(r => Number(r.id));
}

/** Unplayed matches of someone who left after the draw go to their opponents. */
async function walkoversFor(c: PoolClient, pairId: number): Promise<number[]> {
    const done: number[] = [];
    // A walkover win can fill the next match, never this entry's own, so one pass is enough.
    const { rows } = await c.query(
        `select match_id, pair_a_id, status from matches
         where status <> 'completed' and $1 in (pair_a_id, pair_b_id) and pair_a_id is not null and pair_b_id is not null
         order by match_no for update`,
        [pairId]
    );
    for (const m of rows) {
        await writeResult(c, Number(m.match_id), [], Number(m.pair_a_id) === pairId ? 'B' : 'A', m.status === 'in_progress' ? 'retired' : 'walkover');
        done.push(Number(m.match_id));
    }
    return done;
}

async function setEntryStatus(c: PoolClient, t: TournamentRow, pairId: number, status: EntryStatus) {
    const { rows } = await c.query('select id, event_id, status, player2_name from tournament_pairs where id = $1 and tournament_id = $2', [pairId, t.id]);
    const p = rows[0];
    if (!p) throw new ApiError(404, 'Entry not found', 'not_found');
    const before = p.status as EntryStatus;
    if (before === status) return { changed: false, promoted: [] as number[], walkovers: [] as number[] };
    if (!p.event_id) throw new ApiError(400, 'This entry has no event');
    const ev = await lockEvent(c, t.id, Number(p.event_id));
    if (status === 'confirmed' && ev.format === 'doubles' && !p.player2_name) throw new ApiError(400, 'This pair still needs a partner');
    const { rows: used } = await c.query('select 1 from matches where $1 in (pair_a_id, pair_b_id) limit 1', [pairId]);
    let walkovers: number[] = [];
    if (used.length) {
        if (status !== 'withdrawn' && status !== 'confirmed') throw new ApiError(400, 'This entry is in the draw: withdraw it instead');
        if (status === 'withdrawn') walkovers = await walkoversFor(c, pairId);
    } else if (ev.drawn_at && status === 'confirmed') {
        throw new ApiError(400, 'The draw is already made. Remove the draw to add this entry.');
    }
    await c.query('update tournament_pairs set status = $2 where id = $1', [pairId, status]);
    const promoted = before === 'confirmed' && !used.length ? await promoteWaitlist(c, t, ev.id) : [];
    return { changed: true, promoted, walkovers };
}

function afterStatusChange(t: TournamentRow, pairId: number, status: EntryStatus, r: { changed: boolean; promoted: number[]; walkovers: number[] }) {
    if (!r.changed) return;
    void sendEntryEmail(pairId, status);
    void notifyEntry(t.id, pairId, status === 'confirmed' ? 'confirmed' : 'status');
    for (const id of r.promoted) {
        void sendEntryEmail(id, 'confirmed');
        void notifyEntry(t.id, id, 'confirmed');
    }
    for (const id of r.walkovers) void queueJob('match', id, MATCH_DELAY_SECONDS).catch(() => undefined);
}

async function entryByManageToken(token: string) {
    if (!UUID.test(token)) throw new ApiError(404, 'This link does not work', 'not_found');
    const { rows } = await pool.query(
        `select p.id as pair_id, p.status, p.paid, p.player1_name, p.player2_name, p.created_at, e.name as event_name, e.format as event_format, e.fee, e.drawn_at,
                exists (select 1 from matches m where p.id in (m.pair_a_id, m.pair_b_id)) as in_draw,
                (select count(*)::int from tournament_pairs w where w.event_id = p.event_id and w.status = 'waitlist'
                   and (w.created_at, w.id) <= (p.created_at, p.id)) as waitlist_position,
                t.registration_info, ${T_COLS}, p.id as pair_id
         from tournament_entry_contacts k join tournament_pairs p on p.id = k.pair_id
         join tournaments t on t.id = p.tournament_id join tournament_events e on e.id = p.event_id
         where k.manage_token = $1::uuid`,
        [token]
    );
    if (!rows[0]) throw new ApiError(404, 'This link does not work', 'not_found');
    return rows[0];
}

// ---------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------
interface SetInput {
    a: number;
    b: number;
    tiebreak: string | null;
}

async function writeResult(c: PoolClient, matchId: number, sets: SetInput[], winner: 'A' | 'B', type: 'normal' | 'walkover' | 'retired') {
    await c.query('delete from sets where match_id = $1', [matchId]);
    for (const [i, s] of sets.entries()) {
        await c.query(
            `insert into sets (match_id, set_number, games_side_a, games_side_b, tiebreak_played, tiebreak_score) values ($1, $2, $3, $4, $5, $6)`,
            [matchId, i + 1, s.a, s.b, s.tiebreak != null || (type === 'normal' && Math.abs(s.a - s.b) === 1), s.tiebreak]
        );
    }
    const score = sets.map(s => `${s.a}-${s.b}${s.tiebreak ? `(${s.tiebreak})` : ''}`).join(' ');
    const line = type === 'walkover' ? 'W/O' : type === 'retired' ? `${score} ret.`.trim() : score;
    await c.query(
        `update matches set status = 'completed', final_result = $2, score_line = $3, result_type = $4,
                completed_at = coalesce(case when status = 'completed' then completed_at end, now())
         where match_id = $1`,
        [matchId, winner === 'A' ? 'win' : 'loss', line, type]
    );
}

async function lockMatch(c: PoolClient, t: TournamentRow, request: FastifyRequest) {
    const { rows } = await c.query('select * from matches where match_id = $1 and tournament_id = $2 and team_id = $3 for update', [
        idOf(param(request, 'matchId'), 'match'),
        t.id,
        t.team_id,
    ]);
    if (!rows[0]) throw new ApiError(404, 'Match not found', 'not_found');
    return rows[0] as Record<string, any>;
}

async function assertNothingPlayed(c: PoolClient, eventId: number) {
    const { rows } = await c.query("select count(*)::int as n from matches where event_id = $1 and status <> 'scheduled'", [eventId]);
    if (rows[0].n > 0) throw new ApiError(409, 'Some matches of this event have started or finished, so its draw cannot change.', 'played');
}

// ---------------------------------------------------------------------
// Draw
// ---------------------------------------------------------------------
async function saveDraw(c: PoolClient, t: TournamentRow, ev: EventRow, body: Body): Promise<number> {
    await assertNothingPlayed(c, ev.id);
    const entries = listOf(body.entries, 'entries', 256);
    const matches = listOf(body.matches, 'matches', 2000);
    if (!matches.length) throw new ApiError(400, 'The draw has no matches');

    const { rows: pairRows } = await c.query(
        "select id, player1_id, player1_name, player2_id, player2_name from tournament_pairs where event_id = $1 and status = 'confirmed'",
        [ev.id]
    );
    const pairs = new Map(pairRows.map(p => [Number(p.id), p]));
    const drawn = new Set<number>();
    for (const e of entries) {
        const id = idOf(e.pair_id, 'entry');
        if (!pairs.has(id) || drawn.has(id)) throw new ApiError(409, 'The entries changed while you were making the draw. Reload and try again.', 'stale');
        drawn.add(id);
    }
    if (drawn.size !== pairs.size) throw new ApiError(409, 'The entries changed while you were making the draw. Reload and try again.', 'stale');
    if (ev.format === 'doubles' && pairRows.some(p => !p.player2_name)) throw new ApiError(400, 'Every pair needs two players');

    await c.query('delete from matches where event_id = $1', [ev.id]);
    for (const e of entries) {
        await c.query('update tournament_pairs set seed = $2, group_no = $3 where id = $1', [e.pair_id, optInt(e.seed, 'seed'), optInt(e.group_no, 'group')]);
    }

    const { rows: last } = await c.query('select coalesce(max(match_no), 0)::int as n from matches where tournament_id = $1', [t.id]);
    let no = last[0].n as number;
    const idByKey = new Map<string, number>();
    const stages = ['group', 'knockout', 'third_place'];
    const entryId = (v: unknown): number | null => {
        if (v === undefined || v === null) return null;
        const id = idOf(v, 'entry');
        if (!drawn.has(id)) throw new ApiError(400, 'A match uses an entry that is not in the draw');
        return id;
    };
    for (const m of matches) {
        const key = String(m.key ?? '');
        if (!key || idByKey.has(key)) throw new ApiError(400, 'Invalid match key');
        if (!stages.includes(String(m.stage))) throw new ApiError(400, 'Invalid stage');
        const a = entryId(m.a);
        const b = entryId(m.b);
        if (a !== null && a === b) throw new ApiError(400, 'An entry cannot play itself');
        const { rows } = await c.query(
            `insert into matches (team_id, tournament_id, event_id, match_date, location, surface, format, tournament_name, match_type, status,
                                  match_no, round_no, stage, group_no, bracket_round, bracket_pos, pair_a_id, pair_b_id, source_a, source_b)
             values ($1, $2, $3, $4, $5, $6, $7, $8, 'tournament', 'scheduled', $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) returning match_id`,
            [t.team_id, t.id, ev.id, t.event_date, t.location, t.surface, ev.format, t.name, ++no, optInt(m.round_no, 'round'), m.stage,
                optInt(m.group_no, 'group'), optInt(m.bracket_round, 'round'), optInt(m.bracket_pos, 'position'), a, b,
                optPattern(m.source_a, /^\d{1,3}:\d{1,3}$/, 'group place'), optPattern(m.source_b, /^\d{1,3}:\d{1,3}$/, 'group place')]
        );
        const matchId = Number(rows[0].match_id);
        idByKey.set(key, matchId);
        for (const [side, pairId] of [['A', a], ['B', b]] as const) {
            if (pairId === null) continue;
            const p = pairs.get(pairId)!;
            await c.query(
                `insert into match_players (match_id, player_id, display_name, side, role, is_tracked)
                 select $1, x.pid, x.name, $2, x.role, $2 = 'A' from (values ($3::bigint, $4::text, $5::text), ($6::bigint, $7::text, $8::text)) as x(pid, name, role)
                 where x.name is not null`,
                [matchId, side, p.player1_id, p.player1_name, side === 'A' ? 'player' : 'opponent_1', p.player2_id, p.player2_name, side === 'A' ? 'partner' : 'opponent_2']
            );
        }
    }
    const link = (v: unknown): [number, 'A' | 'B'] | null => {
        if (!v || typeof v !== 'object') return null;
        const id = idByKey.get(String((v as Body).key ?? ''));
        if (!id) throw new ApiError(400, 'A match leads to one that does not exist');
        return [id, slotOf((v as Body).slot)];
    };
    for (const m of matches) {
        const next = link(m.next);
        const loser = link(m.loser_next);
        if (!next && !loser) continue;
        await c.query('update matches set next_match_id = $2, next_slot = $3, loser_next_match_id = $4, loser_next_slot = $5 where match_id = $1', [
            idByKey.get(String(m.key)), next?.[0] ?? null, next?.[1] ?? null, loser?.[0] ?? null, loser?.[1] ?? null,
        ]);
    }
    await c.query('update tournament_events set drawn_at = now(), results = null where id = $1', [ev.id]);
    return matches.length;
}

/** Numbers the matches 1..n in playing order (unscheduled ones last). */
async function renumber(c: PoolClient, tournamentId: number) {
    await c.query(
        `update matches m set match_no = x.n from (
             select match_id, row_number() over (order by (scheduled_time is null), match_date, scheduled_time,
                    case when court ~ '^\\d{1,3}$' then court::int end nulls last, match_no, match_id) as n
             from matches where tournament_id = $1
         ) x where m.match_id = x.match_id and m.match_no is distinct from x.n`,
        [tournamentId]
    );
}

// ---------------------------------------------------------------------
export async function registerTournamentRoutes(app: FastifyInstance) {
    // ----- Public registration -----
    app.post(
        '/api/public/tournaments/:token/register',
        { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } },
        async request => {
            const token = param(request, 'token');
            const { rows } = UUID.test(token)
                ? await pool.query(`select ${T_COLS} from tournaments t where t.public_token = $1::uuid`, [token])
                : { rows: [] };
            if (!rows[0]) throw new ApiError(404, 'This link does not work', 'not_found');
            // Hidden field: only bots fill it in.
            if (bodyOf(request).website) throw new ApiError(400, 'Could not register');
            return register(request, toTournament(rows[0]), null);
        }
    );

    app.get('/api/public/entries/:manageToken', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async request => {
        const e = await entryByManageToken(param(request, 'manageToken'));
        return {
            data: {
                status: e.status,
                paid: e.paid,
                player1_name: e.player1_name,
                player2_name: e.player2_name,
                needs_partner: e.event_format === 'doubles' && !e.player2_name,
                waitlist_position: e.status === 'waitlist' ? e.waitlist_position : null,
                in_draw: e.in_draw,
                event_name: e.event_name,
                fee: e.fee,
                registration_info: e.registration_info,
                tournament: { name: e.name, event_date: e.event_date, location: e.location, public_token: e.public_token },
            },
        };
    });

    app.post('/api/public/entries/:manageToken/withdraw', { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async request => {
        const e = await entryByManageToken(param(request, 'manageToken'));
        const t = toTournament(e as TournamentRow);
        const pairId = Number(e.pair_id);
        if (e.in_draw) throw new ApiError(400, 'The draw is made. Please contact the organiser to withdraw.', 'in_draw');
        if (e.status === 'withdrawn' || e.status === 'declined') return { data: { status: e.status } };
        const r = await tx(c => setEntryStatus(c, t, pairId, 'withdrawn'));
        afterStatusChange(t, pairId, 'withdrawn', r);
        void logActivity(request, { action: 'entry.withdraw', entity: 'tournaments', entityId: String(t.id), teamId: t.team_id });
        return { data: { status: 'withdrawn' } };
    });

    // ----- Members -----
    app.post('/api/tournaments/:id/register', { config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } }, async request => {
        const { userId, t } = await access(request, 'member');
        return register(request, t, userId);
    });

    app.get('/api/tournaments/:id/my-entries', async request => {
        const { userId, t } = await access(request, 'member');
        const { rows } = await pool.query(
            `select p.id, p.event_id, p.status, case when k.user_id = $2 then k.manage_token end as manage_token
             from tournament_pairs p left join tournament_entry_contacts k on k.pair_id = p.id
             where p.tournament_id = $1 and (k.user_id = $2 or exists (
                 select 1 from players pl where pl.user_id = $2 and pl.team_id = $3 and pl.player_id in (p.player1_id, p.player2_id)))
             order by p.id`,
            [t.id, userId, t.team_id]
        );
        return { data: rows.map(r => ({ pair_id: Number(r.id), event_id: r.event_id == null ? null : Number(r.event_id), status: r.status, manage_token: r.manage_token })) };
    });

    // ----- Entries (editors) -----
    app.get('/api/tournaments/:id/contacts', async request => {
        const { t } = await access(request, 'editor');
        const { rows } = await pool.query(
            `select k.pair_id, k.email, k.phone, k.note, k.manage_token, k.created_at
             from tournament_entry_contacts k join tournament_pairs p on p.id = k.pair_id where p.tournament_id = $1`,
            [t.id]
        );
        return { data: rows.map(r => ({ ...r, pair_id: Number(r.pair_id) })) };
    });

    app.post('/api/tournaments/:id/entries', async request => {
        const { userId, t } = await access(request, 'editor');
        const body = bodyOf(request);
        const eventId = idOf(body.event_id, 'event');
        const contact = { email: emailOf(body.email), phone: text(body.phone, 50, 'Phone'), note: text(body.note, 500, 'Note') };
        const out = await tx(async c => {
            const ev = await lockEvent(c, t.id, eventId);
            if (ev.drawn_at) throw new ApiError(400, 'The draw is already made. Remove the draw to add entries.');
            const a = await personOf(c, t.team_id, body.player1, true);
            if (!a) throw new ApiError(400, 'Choose a player');
            const b = ev.format === 'doubles' ? await personOf(c, t.team_id, body.player2, true) : null;
            const people = b ? [a, b] : [a];
            await assertNotEntered(c, ev.id, people);
            const status: EntryStatus = ev.format === 'doubles' && !b ? 'pending' : 'confirmed';
            return { ...(await insertEntry(c, t, ev, { people, status, ...contact, userId: null })), status };
        });
        void logActivity(request, { userId, action: 'entry.add', entity: 'tournaments', entityId: String(t.id), teamId: t.team_id });
        void notifyEntry(t.id, out.pairId, out.status === 'confirmed' ? 'confirmed' : 'status');
        return { data: { pair_id: out.pairId, status: out.status } };
    });

    app.patch('/api/tournaments/:id/entries/:pairId', async request => {
        const { userId, t } = await access(request, 'editor');
        const pairId = idOf(param(request, 'pairId'), 'entry');
        const body = bodyOf(request);
        const status = body.status as EntryStatus | undefined;
        if (status !== undefined && !STATUSES.includes(status)) throw new ApiError(400, 'Invalid status');
        const r = await tx(async c => {
            const { rows } = await c.query('select id from tournament_pairs where id = $1 and tournament_id = $2 for update', [pairId, t.id]);
            if (!rows[0]) throw new ApiError(404, 'Entry not found', 'not_found');
            if (typeof body.paid === 'boolean') await c.query('update tournament_pairs set paid = $2 where id = $1', [pairId, body.paid]);
            if (typeof body.checked_in === 'boolean') {
                await c.query('update tournament_pairs set checked_in_at = case when $2 then coalesce(checked_in_at, now()) end where id = $1', [pairId, body.checked_in]);
            }
            if ('email' in body || 'phone' in body || 'note' in body) {
                await c.query(
                    `insert into tournament_entry_contacts (pair_id, email, phone, note) values ($1, $2, $3, $4)
                     on conflict (pair_id) do update set
                        email = case when $5 then excluded.email else tournament_entry_contacts.email end,
                        phone = case when $6 then excluded.phone else tournament_entry_contacts.phone end,
                        note  = case when $7 then excluded.note  else tournament_entry_contacts.note end`,
                    [pairId, emailOf(body.email), text(body.phone, 50, 'Phone'), text(body.note, 500, 'Note'), 'email' in body, 'phone' in body, 'note' in body]
                );
            }
            return status ? setEntryStatus(c, t, pairId, status) : null;
        });
        if (status && r) {
            afterStatusChange(t, pairId, status, r);
            if (r.changed) void logActivity(request, { userId, action: `entry.${status}`, entity: 'tournaments', entityId: String(t.id), teamId: t.team_id });
        }
        return { data: { ok: true, promoted: r?.promoted ?? [], walkovers: r?.walkovers.length ?? 0 } };
    });

    app.post('/api/tournaments/:id/entries/:pairId/merge', async request => {
        const { t } = await access(request, 'editor');
        const pairId = idOf(param(request, 'pairId'), 'entry');
        const otherId = idOf(bodyOf(request).other_id, 'entry');
        if (pairId === otherId) throw new ApiError(400, 'Choose another person');
        await tx(async c => {
            const { rows } = await c.query(
                `select p.*, k.email, k.phone, k.note from tournament_pairs p left join tournament_entry_contacts k on k.pair_id = p.id
                 where p.id = any($1::bigint[]) and p.tournament_id = $2 for update of p`,
                [[pairId, otherId], t.id]
            );
            const a = rows.find(r => Number(r.id) === pairId);
            const b = rows.find(r => Number(r.id) === otherId);
            if (!a || !b || a.event_id !== b.event_id) throw new ApiError(404, 'Entry not found', 'not_found');
            if (a.player2_name || b.player2_name) throw new ApiError(400, 'Both entries must be waiting for a partner');
            const ev = await lockEvent(c, t.id, Number(a.event_id));
            if (ev.format !== 'doubles' || ev.drawn_at) throw new ApiError(400, 'Pairs cannot change now');
            await c.query("update tournament_pairs set player2_id = $2, player2_name = $3, status = 'confirmed' where id = $1", [pairId, b.player1_id, b.player1_name]);
            const extra = [b.phone, b.email, b.note].filter(Boolean).join(', ');
            if (extra) {
                await c.query(
                    `insert into tournament_entry_contacts (pair_id, note) values ($1, $2)
                     on conflict (pair_id) do update set note = left(concat_ws(' | ', tournament_entry_contacts.note, excluded.note), 500)`,
                    [pairId, `${b.player1_name}: ${extra}`.slice(0, 500)]
                );
            }
            await c.query('delete from tournament_pairs where id = $1', [otherId]);
        });
        void sendEntryEmail(pairId, 'confirmed');
        void notifyEntry(t.id, pairId, 'confirmed');
        return { data: { ok: true } };
    });

    // ----- Draw -----
    app.put('/api/tournaments/:id/events/:eventId/draw', async request => {
        const { userId, t } = await access(request, 'editor');
        const eventId = idOf(param(request, 'eventId'), 'event');
        const count = await tx(async c => {
            const n = await saveDraw(c, t, await lockEvent(c, t.id, eventId), bodyOf(request));
            await renumber(c, t.id);
            return n;
        });
        void logActivity(request, { userId, action: 'draw.save', entity: 'tournaments', entityId: String(t.id), teamId: t.team_id, details: { count } });
        return { data: { matches: count } };
    });

    app.delete('/api/tournaments/:id/events/:eventId/draw', async request => {
        const { userId, t } = await access(request, 'editor');
        const eventId = idOf(param(request, 'eventId'), 'event');
        await tx(async c => {
            await lockEvent(c, t.id, eventId);
            await assertNothingPlayed(c, eventId);
            await c.query('delete from matches where event_id = $1', [eventId]);
            await c.query('update tournament_events set drawn_at = null, results = null where id = $1', [eventId]);
            await c.query('update tournament_pairs set group_no = null where event_id = $1', [eventId]);
            await renumber(c, t.id);
        });
        void logActivity(request, { userId, action: 'draw.remove', entity: 'tournaments', entityId: String(t.id), teamId: t.team_id });
        return { data: { ok: true } };
    });

    app.put('/api/tournaments/:id/events/:eventId/slots', async request => {
        const { t } = await access(request, 'editor');
        const eventId = idOf(param(request, 'eventId'), 'event');
        const slots = listOf(bodyOf(request).slots, 'slots', 256);
        await tx(async c => {
            await lockEvent(c, t.id, eventId);
            for (const s of slots) {
                const pairId = s.pair_id === null ? null : idOf(s.pair_id, 'entry');
                await c.query('select app_fill_match_slot($1, $2, $3, $4)', [eventId, idOf(s.match_id, 'match'), slotOf(s.slot), pairId]);
            }
        });
        return { data: { ok: true } };
    });

    // ----- Schedule -----
    app.put('/api/tournaments/:id/schedule', async request => {
        const { userId, t } = await access(request, 'editor');
        const items = listOf(bodyOf(request).items, 'items', 2000).map(i => ({
            match_id: idOf(i.match_id, 'match'),
            match_date: optPattern(i.match_date, DATE, 'date') ?? t.event_date,
            scheduled_time: optPattern(i.scheduled_time, TIME, 'time'),
            court: text(i.court, 20, 'Court'),
        }));
        await tx(async c => {
            // Matches already on court or finished keep their time and court.
            await c.query(
                `update matches m set match_date = x.match_date, scheduled_time = x.scheduled_time, court = x.court
                 from jsonb_to_recordset($1::jsonb) as x(match_id bigint, match_date date, scheduled_time time, court text)
                 where m.match_id = x.match_id and m.tournament_id = $2 and m.team_id = $3 and m.status = 'scheduled'`,
                [JSON.stringify(items), t.id, t.team_id]
            );
            await renumber(c, t.id);
        });
        void logActivity(request, { userId, action: 'schedule.save', entity: 'tournaments', entityId: String(t.id), teamId: t.team_id, details: { count: items.length } });
        return { data: { ok: true } };
    });

    // ----- Running the matches -----
    app.put('/api/tournaments/:id/matches/:matchId/result', async request => {
        const { userId, t } = await access(request, 'editor');
        const body = bodyOf(request);
        const winner = slotOf(body.winner);
        const type = body.result_type ?? 'normal';
        if (type !== 'normal' && type !== 'walkover' && type !== 'retired') throw new ApiError(400, 'Invalid result type');
        const sets: SetInput[] = type === 'walkover' ? [] : listOf(body.sets ?? [], 'sets', 5).map(s => {
            const [a, b] = [Number(s.a), Number(s.b)];
            if (![a, b].every(n => Number.isInteger(n) && n >= 0 && n <= 99)) throw new ApiError(400, 'Invalid score');
            return { a, b, tiebreak: optPattern(s.tiebreak, /^\d{1,2}$/, 'tiebreak') };
        });
        if (type === 'normal' && !sets.length) throw new ApiError(400, 'Enter the score');
        const matchId = await tx(async c => {
            const m = await lockMatch(c, t, request);
            if (m.event_id && (!m.pair_a_id || !m.pair_b_id)) throw new ApiError(400, 'Both sides must be known before entering a result');
            await writeResult(c, Number(m.match_id), sets, winner, type);
            return Number(m.match_id);
        });
        void queueJob('match', matchId, MATCH_DELAY_SECONDS).catch(() => undefined);
        void logActivity(request, { userId, action: 'match.result', entity: 'matches', entityId: String(matchId), teamId: t.team_id });
        return { data: { ok: true } };
    });

    app.delete('/api/tournaments/:id/matches/:matchId/result', async request => {
        const { userId, t } = await access(request, 'editor');
        const matchId = await tx(async c => {
            const m = await lockMatch(c, t, request);
            await c.query('delete from sets where match_id = $1', [m.match_id]);
            await c.query(
                `update matches set status = 'scheduled', final_result = null, score_line = null, completed_at = null, started_at = null, result_type = 'normal'
                 where match_id = $1`,
                [m.match_id]
            );
            return Number(m.match_id);
        });
        void logActivity(request, { userId, action: 'match.result_removed', entity: 'matches', entityId: String(matchId), teamId: t.team_id });
        return { data: { ok: true } };
    });

    app.post('/api/tournaments/:id/matches/:matchId/call', async request => {
        const { userId, t } = await access(request, 'editor');
        const court = text(bodyOf(request).court, 20, 'Court'); // null = back to the queue
        const matchId = await tx(async c => {
            // One call at a time per tournament, so two people cannot fill the same court.
            await c.query('select 1 from tournaments where id = $1 for update', [t.id]);
            const m = await lockMatch(c, t, request);
            if (m.status === 'completed') throw new ApiError(400, 'This match is already finished');
            if (court) {
                if (!m.pair_a_id || !m.pair_b_id) throw new ApiError(400, 'Both sides must be known first');
                const { rows: busy } = await c.query(
                    "select match_no from matches where tournament_id = $1 and status = 'in_progress' and court = $2 and match_id <> $3 limit 1",
                    [t.id, court, m.match_id]
                );
                if (busy[0]) throw new ApiError(409, `Court ${court} is busy with match ${busy[0].match_no}`, 'busy');
                await c.query("update matches set status = 'in_progress', court = $2, started_at = coalesce(started_at, now()) where match_id = $1", [m.match_id, court]);
            } else {
                await c.query("update matches set status = 'scheduled', started_at = null where match_id = $1", [m.match_id]);
            }
            return Number(m.match_id);
        });
        if (court) void notifyMatchCalled(matchId, court);
        void logActivity(request, { userId, action: court ? 'match.called' : 'match.uncalled', entity: 'matches', entityId: String(matchId), teamId: t.team_id });
        return { data: { ok: true } };
    });

    // ----- Official results -----
    app.post('/api/tournaments/:id/publish', async request => {
        const { userId, t } = await access(request, 'editor');
        const body = bodyOf(request);
        if (body.results === null) {
            await pool.query('update tournaments set results_published_at = null, updated_at = now() where id = $1', [t.id]);
            void logActivity(request, { userId, action: 'results.unpublish', entity: 'tournaments', entityId: String(t.id), teamId: t.team_id });
            return { data: { ok: true } };
        }
        const results = listOf(body.results, 'results', 50);
        if (!results.length) throw new ApiError(400, 'There are no results to publish');
        const first = await tx(async c => {
            for (const r of results) {
                const eventId = idOf(r.event_id, 'event');
                await lockEvent(c, t.id, eventId);
                const places = listOf(r.places, 'places', 256).map(p => ({ place: optInt(p.place, 'place'), pair_id: idOf(p.pair_id, 'entry') }));
                const { rows } = await c.query('select count(*)::int as n from tournament_pairs where event_id = $1 and id = any($2::bigint[])', [
                    eventId, places.map(p => p.pair_id),
                ]);
                if (rows[0].n !== places.length) throw new ApiError(400, 'A place uses an entry that is not in the event');
                await c.query('update tournament_events set results = $2::jsonb where id = $1', [eventId, JSON.stringify(places)]);
            }
            const { rows } = await c.query(
                `update tournaments t set results_published_at = now(), updated_at = now()
                 from (select results_published_at is null as first from tournaments where id = $1) o where t.id = $1 returning o.first`,
                [t.id]
            );
            return rows[0].first as boolean;
        });
        if (first) void notifyResultsPublished(t.id);
        void logActivity(request, { userId, action: 'results.publish', entity: 'tournaments', entityId: String(t.id), teamId: t.team_id });
        return { data: { ok: true } };
    });
}
