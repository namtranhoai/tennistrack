/**
 * Weekly club sessions and who is coming.
 *
 *   GET    /api/teams/:teamId/sessions         upcoming sessions with the people coming; weekly schedule
 *                                              ?past=1: the sessions held in the last 12 weeks
 *   POST   /api/teams/:teamId/session-series   new weekly session (admins)
 *   PATCH  /api/session-series/:id             change it from the next date on (admins)
 *   DELETE /api/session-series/:id             stop it; past sessions stay (admins)
 *   POST   /api/sessions/:id/cancel            { cancelled, reason? } one date only (admins)
 *   PUT    /api/sessions/:id/rsvp              { status: 'going' | 'not_going' | null, player_id? }
 *   PUT    /api/sessions/:id/attendance        { player_ids, present } from the day itself on (admins);
 *                                              everyone for themselves, on the day only
 *   POST   /api/sessions/:id/rounds            make the pairs of the next round, or the last one again; from the day itself on (admins)
 *   DELETE /api/sessions/:id/rounds/:no        remove the last round (admins)
 *   POST   /api/sessions/:id/rounds/:no/swap   { player_ids: [x, y] } two people change places (admins)
 *
 * People answer for the player linked to their account, viewers included: it is
 * about themselves, not the team's data. Admins answer for anyone, also after the start.
 *
 * Each date is a row in club_sessions, made WEEKS_AHEAD weeks ahead by
 * ensureSessions(). Dates and times are local to TIME_ZONE.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import { pool } from './db.js';
import { ApiError } from './query.js';
import { requireUser } from './auth.js';
import { logActivity } from './activity.js';
import { notify, type NewNotification } from './notify.js';
import { addDays, linkedUsers, localParts, shortDate, TIME_ZONE } from './notifyData.js';
import { deleteRound, readRoundRequest, roundsOf, saveRound, swapPlayers } from './sessionRounds.js';

const WEEKS_AHEAD = 4;
const PAST_WEEKS = 12;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINK = '/dashboard/sessions';

type Db = Pick<PoolClient, 'query'>;

/** SQL: the club's local time, with the time zone in parameter `$n`. */
const localNow = (n: number) => `(now() at time zone $${n}::text)`;

interface SeriesInput {
    title: string;
    weekday: number;
    start_time: string;
    end_time: string;
    location: string | null;
    capacity: number | null;
    notes: string | null;
    starts_on: string;
    ends_on: string | null;
}

interface SessionRow {
    id: number;
    team_id: string;
    session_date: string;
    title: string;
    start_time: string;
    end_time: string;
    location: string | null;
    capacity: number | null;
    cancelled: boolean;
    started: boolean;
    /** The day has come: attendance can be taken */
    check_in: boolean;
    today: boolean;
}

// ---------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------
/** Makes the missing dates of the coming weeks, for one team or all. Safe to repeat. */
export async function ensureSessions(teamId: string | null, db: Db = pool): Promise<void> {
    // "for share" waits for a change to the series that is being saved
    await db.query(
        `insert into club_sessions (series_id, team_id, session_date, title, start_time, end_time, location, capacity, notes)
         select s.id, s.team_id, d::date, s.title, s.start_time, s.end_time, s.location, s.capacity, s.notes
         from session_series s
         cross join lateral generate_series(greatest(s.starts_on, ${localNow(1)}::date)::timestamp,
                                            least(coalesce(s.ends_on, 'infinity'), ${localNow(1)}::date + $2::int)::timestamp, interval '1 day') d
         where s.active and ($3::uuid is null or s.team_id = $3) and extract(isodow from d) = s.weekday
           and d + s.start_time > ${localNow(1)}
           and not exists (select 1 from club_sessions c where c.series_id = s.id and c.session_date = d::date)
         for share of s
         on conflict (series_id, session_date) do nothing`,
        [TIME_ZONE, WEEKS_AHEAD * 7, teamId]
    );
}

const SESSION_COLUMNS = `c.id::float8 as id, c.team_id, to_char(c.session_date, 'YYYY-MM-DD') as session_date, c.title,
    to_char(c.start_time, 'HH24:MI') as start_time, to_char(c.end_time, 'HH24:MI') as end_time, c.location, c.capacity,
    c.cancelled_at is not null as cancelled, c.session_date + c.start_time <= ${localNow(1)} as started,
    c.session_date <= ${localNow(1)}::date as check_in,
    c.session_date = ${localNow(1)}::date as today`;

/** Who has a spot in each session, in the order they signed up. */
async function playersIn(db: Db, sessionIds: number[]): Promise<Map<number, Set<number>>> {
    const { rows } = await db.query(
        `select session_id, player_id from (
             select r.session_id, r.player_id, c.capacity, row_number() over (partition by r.session_id order by r.joined_at, r.player_id) as n
             from session_rsvps r join club_sessions c on c.id = r.session_id
             where r.session_id = any($1::bigint[]) and r.status = 'going'
         ) x where capacity is null or n <= capacity`,
        [sessionIds]
    );
    const out = new Map(sessionIds.map(id => [id, new Set<number>()]));
    for (const r of rows) out.get(Number(r.session_id))!.add(Number(r.player_id));
    return out;
}

async function listSessions(teamId: string, userId: string, past: boolean) {
    if (!past) await ensureSessions(teamId);
    const { rows: sessions } = await pool.query(
        `select ${SESSION_COLUMNS}, c.series_id::float8 as series_id, c.notes, c.cancel_reason
         from club_sessions c where c.team_id = $2 and ${past
            ? `c.cancelled_at is null and c.session_date < ${localNow(1)}::date and c.session_date >= ${localNow(1)}::date - ${PAST_WEEKS * 7}`
            : `c.session_date >= ${localNow(1)}::date`}
         order by c.session_date ${past ? 'desc' : ''}, c.start_time, c.id`,
        [TIME_ZONE, teamId]
    );
    const { rows: answers } = await pool.query(
        `select r.session_id, r.player_id::float8 as player_id, r.status, p.full_name as name, r.checked_in_at is not null as present
         from session_rsvps r join players p on p.player_id = r.player_id
         where r.session_id = any($1::bigint[]) order by r.joined_at, r.player_id`,
        [sessions.map(s => s.id)]
    );
    const { rows: me } = await pool.query('select player_id::float8 as player_id, full_name as name from players where team_id = $1 and user_id = $2', [teamId, userId]);
    const { rows: series } = await pool.query(
        `select id::float8 as id, title, weekday, to_char(start_time, 'HH24:MI') as start_time, to_char(end_time, 'HH24:MI') as end_time,
                location, capacity, notes, to_char(starts_on, 'YYYY-MM-DD') as starts_on, to_char(ends_on, 'YYYY-MM-DD') as ends_on
         from session_series where team_id = $1 and active and (ends_on is null or ends_on >= $2::date)
         order by weekday, start_time, id`,
        [teamId, localParts().date]
    );
    const rounds = await roundsOf(pool, teamId, sessions);
    return {
        me: me[0] ?? null,
        series,
        sessions: sessions.map(({ team_id: _, ...s }) => {
            const mine = answers.filter(a => Number(a.session_id) === s.id);
            const people = (status: string) => mine.filter(a => a.status === status).map(({ player_id, name }) => ({ player_id, name }));
            const going = people('going');
            const spots = s.capacity ?? going.length;
            return { ...s, going: going.slice(0, spots), waiting: going.slice(spots), not_going: people('not_going'),
                present: mine.filter(a => a.present).map(a => a.player_id as number), rounds: rounds.get(s.id)! };
        }),
    };
}

// ---------------------------------------------------------------------
// Checking input and rights
// ---------------------------------------------------------------------
export function idParam(params: unknown): number {
    const id = Number((params as Record<string, string>).id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new ApiError(400, 'Invalid id');
    return id;
}

export async function rightsIn(teamId: string, userId: string): Promise<{ member: boolean; admin: boolean }> {
    const { rows } = await pool.query('select app_is_member($1::uuid, $2::uuid) as member, app_is_admin($1::uuid, $2::uuid) as admin', [teamId, userId]);
    return rows[0];
}

/** 404 for people outside the team, so ids don't leak. */
async function requireAdmin(teamId: string | undefined, userId: string, refusal = 'Only team admins can change the weekly sessions'): Promise<string> {
    const rights = teamId ? await rightsIn(teamId, userId) : null;
    if (!teamId || !rights?.member) throw new ApiError(404, 'Session not found', 'not_found');
    if (!rights.admin) throw new ApiError(403, refusal, '42501');
    return teamId;
}

export function isDate(v: unknown): v is string {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function readSeries(body: unknown): SeriesInput {
    const b = (body ?? {}) as Record<string, unknown>;
    const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) || null : null);
    const time = (v: unknown) => {
        if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new ApiError(400, 'Enter the start and end time');
        return v;
    };
    const title = text(b.title, 100);
    if (!title) throw new ApiError(400, 'Give the session a name');
    const weekday = Number(b.weekday);
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) throw new ApiError(400, 'Choose a day of the week');
    const start_time = time(b.start_time);
    const end_time = time(b.end_time);
    if (end_time <= start_time) throw new ApiError(400, 'The end time must be after the start time');
    const capacity = b.capacity == null || b.capacity === '' ? null : Number(b.capacity);
    if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1 || capacity > 1000)) throw new ApiError(400, 'The number of spots must be between 1 and 1000');
    if (!isDate(b.starts_on)) throw new ApiError(400, 'Choose the first date');
    const ends_on = b.ends_on == null || b.ends_on === '' ? null : b.ends_on;
    if (ends_on !== null && !isDate(ends_on)) throw new ApiError(400, 'The last date is not valid');
    if (ends_on !== null && ends_on < b.starts_on) throw new ApiError(400, 'The last date is before the first date');
    return { title, weekday, start_time, end_time, location: text(b.location, 200), capacity, notes: text(b.notes, 1000), starts_on: b.starts_on, ends_on };
}

export async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
        await client.query('begin');
        const result = await work(client);
        await client.query('commit');
        return result;
    } catch (err) {
        await client.query('rollback');
        throw err;
    } finally {
        client.release();
    }
}

// ---------------------------------------------------------------------
// Telling people. None of these throw.
// ---------------------------------------------------------------------
type Message = Pick<NewNotification, 'type' | 'dedupeKey' | 'title' | 'body'>;

async function tell(teamId: string, playerIds: Iterable<number>, message: Message, exceptUser?: string): Promise<void> {
    try {
        const users = new Set((await linkedUsers([...playerIds])).values());
        if (exceptUser) users.delete(exceptUser);
        await notify([...users].map(userId => ({ userId, teamId, link: LINK, ...message })));
    } catch (err) {
        console.error('session notification failed', err);
    }
}

const whenLine = (s: Pick<SessionRow, 'session_date' | 'start_time' | 'end_time' | 'location'>) =>
    `${shortDate(s.session_date)}, ${s.start_time}–${s.end_time}${s.location ? ` · ${s.location}` : ''}`;

/** Compares who had a spot before and after a change. */
async function tellMoved(before: Map<number, Set<number>>, after: Map<number, Set<number>>, exceptUser: string): Promise<void> {
    const { rows } = await pool.query<SessionRow>(`select ${SESSION_COLUMNS} from club_sessions c where c.id = any($2::bigint[])`, [TIME_ZONE, [...after.keys()]]);
    const { rows: going } = await pool.query("select session_id, player_id from session_rsvps where status = 'going' and session_id = any($1::bigint[])", [[...after.keys()]]);
    for (const s of rows) {
        if (s.started || s.cancelled) continue;
        const was = before.get(s.id) ?? new Set();
        const is = after.get(s.id)!;
        const people = going.filter(r => Number(r.session_id) === s.id).map(r => Number(r.player_id));
        const key = `${s.id}:${Date.now()}`;
        await tell(s.team_id, people.filter(p => is.has(p) && !was.has(p)),
            { type: 'session_change', dedupeKey: `session_spot:${key}`, title: `You have a spot: ${s.title}`, body: `${whenLine(s)}. You are off the waiting list.` }, exceptUser);
        await tell(s.team_id, people.filter(p => was.has(p) && !is.has(p)),
            { type: 'session_change', dedupeKey: `session_wait:${key}`, title: `You are on the waiting list: ${s.title}`, body: `${whenLine(s)}. There are fewer spots now.` }, exceptUser);
    }
}

/**
 * From NOTIFY_REMINDER_HOUR on: the day before to everyone with a spot, and from two
 * days before to everyone who has not answered. Called by the notification worker.
 */
export async function sessionReminders(now = new Date()): Promise<void> {
    await ensureSessions(null);
    const local = localParts(now);
    const hour = Number(process.env.NOTIFY_REMINDER_HOUR ?? 8);
    if (local.hour < hour) return;
    const tomorrow = addDays(local.date, 1);
    const { rows } = await pool.query<SessionRow>(
        `select ${SESSION_COLUMNS} from club_sessions c
         where c.session_date between $2::date and $2::date + 1 and c.cancelled_at is null`,
        [TIME_ZONE, tomorrow]
    );
    const spots = await playersIn(pool, rows.map(s => s.id));
    for (const s of rows) {
        if (s.session_date === tomorrow) {
            // Someone who signs up later that day does not need a reminder
            const { rows: early } = await pool.query(
                `select player_id from session_rsvps where session_id = $1 and joined_at at time zone $2::text < $3::date + make_interval(hours => $4)`,
                [s.id, TIME_ZONE, local.date, hour]
            );
            await tell(s.team_id, early.map(r => Number(r.player_id)).filter(p => spots.get(s.id)!.has(p)),
                { type: 'session_soon', dedupeKey: `session_soon:${s.id}:${s.session_date}`, title: `Tomorrow: ${s.title}`, body: `${whenLine(s)}. Can't make it? Say so in the app, so someone else can have your spot.` });
        }
        const { rows: silent } = await pool.query(
            `select p.player_id from players p where p.team_id = $1 and p.user_id is not null
               and not exists (select 1 from session_rsvps r where r.session_id = $2 and r.player_id = p.player_id)`,
            [s.team_id, s.id]
        );
        await tell(s.team_id, silent.map(r => Number(r.player_id)),
            { type: 'session_ask', dedupeKey: `session_ask:${s.id}:${s.session_date}`, title: `Are you coming? ${s.title}`, body: whenLine(s) });
    }
}

// ---------------------------------------------------------------------
// Changing a series
// ---------------------------------------------------------------------
/** Everyone who signed up for these sessions. */
async function signedUp(db: Db, sessionIds: number[]): Promise<Set<number>> {
    const { rows } = await db.query("select distinct player_id from session_rsvps where status = 'going' and session_id = any($1::bigint[])", [sessionIds]);
    return new Set(rows.map(r => Number(r.player_id)));
}

/** Sessions of the series that have not started; locked, so nobody signs up meanwhile. */
async function comingSessions(client: PoolClient, seriesId: number): Promise<{ id: number; cancelled: boolean }[]> {
    const { rows } = await client.query(
        `select id::float8 as id, cancelled_at is not null as cancelled from club_sessions
         where series_id = $2 and session_date + start_time > ${localNow(1)} order by id for update`,
        [TIME_ZONE, seriesId]
    );
    return rows;
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

async function updateSeries(id: number, teamId: string, next: SeriesInput, userId: string): Promise<void> {
    const change = await inTransaction(async client => {
        const { rows } = await client.query(
            `select weekday, to_char(start_time, 'HH24:MI') as start_time, to_char(end_time, 'HH24:MI') as end_time, location
             from session_series where id = $1 and active for update`,
            [id]
        );
        const old = rows[0];
        if (!old) throw new ApiError(404, 'Session not found', 'not_found');
        const coming = await comingSessions(client, id);
        const ids = coming.map(s => s.id);
        const before = await playersIn(client, ids);
        await client.query(
            `update session_series set title = $2, weekday = $3, start_time = $4, end_time = $5, location = $6, capacity = $7, notes = $8,
                    starts_on = $9, ends_on = $10 where id = $1`,
            [id, next.title, next.weekday, next.start_time, next.end_time, next.location, next.capacity, next.notes, next.starts_on, next.ends_on]
        );
        const shift = (next.weekday - old.weekday + 7) % 7;
        // Another weekday: every date moves on to the next one, with the people who signed up
        await client.query(
            `update club_sessions set session_date = session_date + $2::int, title = $3, start_time = $4, end_time = $5, location = $6, capacity = $7, notes = $8
             where id = any($1::bigint[])`,
            [ids, shift, next.title, next.start_time, next.end_time, next.location, next.capacity, next.notes]
        );
        if (shift) {
            await client.query('update session_rsvps set checked_in_at = null where session_id = any($1::bigint[])', [ids]);
            await client.query('delete from session_rounds where session_id = any($1::bigint[])', [ids]);
        }
        const { rows: outside } = await client.query(
            'select id::float8 as id from club_sessions where id = any($1::bigint[]) and (session_date < $2::date or session_date > $3::date)',
            [ids, next.starts_on, next.ends_on ?? 'infinity']
        );
        const gone = new Set(outside.map(r => r.id as number));
        const held = coming.filter(s => !s.cancelled);
        const dropped = await signedUp(client, held.filter(s => gone.has(s.id)).map(s => s.id));
        await client.query('delete from club_sessions where id = any($1::bigint[])', [[...gone]]);
        await ensureSessions(teamId, client);
        const kept = ids.filter(s => !gone.has(s));
        const moved = old.weekday !== next.weekday || old.start_time !== next.start_time || old.end_time !== next.end_time || old.location !== next.location;
        return {
            before,
            after: await playersIn(client, kept),
            dropped,
            moved: moved ? await signedUp(client, held.filter(s => !gone.has(s.id)).map(s => s.id)) : new Set<number>(),
        };
    });
    const key = `${id}:${Date.now()}`;
    await tell(teamId, change.moved, {
        type: 'session_change', dedupeKey: `session_moved:${key}`, title: `Changed: ${next.title}`,
        body: `Now every ${WEEKDAYS[next.weekday - 1]}, ${next.start_time}–${next.end_time}${next.location ? ` · ${next.location}` : ''}. You are still signed up; check that it suits you.`,
    }, userId);
    await tell(teamId, change.dropped, {
        type: 'session_change', dedupeKey: `session_dropped:${key}`, title: `Dates removed: ${next.title}`,
        body: 'One or more sessions you signed up for will not be held. Check the dates that are left.',
    }, userId);
    if (change.after.size) await tellMoved(change.before, change.after, userId).catch(err => console.error('session notification failed', err));
}

async function stopSeries(id: number, teamId: string, userId: string): Promise<void> {
    const { title, people } = await inTransaction(async client => {
        const { rows } = await client.query('update session_series set active = false where id = $1 and active returning title', [id]);
        if (!rows[0]) throw new ApiError(404, 'Session not found', 'not_found');
        const coming = await comingSessions(client, id);
        const people = await signedUp(client, coming.filter(s => !s.cancelled).map(s => s.id));
        await client.query('delete from club_sessions where id = any($1::bigint[])', [coming.map(s => s.id)]);
        return { title: rows[0].title as string, people };
    });
    await tell(teamId, people, { type: 'session_change', dedupeKey: `session_stopped:${id}`, title: `No longer held: ${title}`, body: 'The sessions you signed up for are off.' }, userId);
}

// ---------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------
async function seriesTeam(id: number): Promise<string | undefined> {
    return (await pool.query('select team_id from session_series where id = $1 and active', [id])).rows[0]?.team_id;
}

async function lockSession(client: PoolClient, id: number): Promise<SessionRow> {
    const { rows } = await client.query<SessionRow>(`select ${SESSION_COLUMNS} from club_sessions c where c.id = $2 for update`, [TIME_ZONE, id]);
    if (!rows[0]) throw new ApiError(404, 'Session not found', 'not_found');
    return rows[0];
}

export async function registerSessionRoutes(app: FastifyInstance) {
    app.get('/api/teams/:teamId/sessions', async request => {
        const userId = await requireUser(request);
        const { teamId } = request.params as { teamId: string };
        if (!UUID.test(teamId) || !(await rightsIn(teamId, userId)).member) throw new ApiError(404, 'Team not found', 'not_found');
        return { data: await listSessions(teamId, userId, (request.query as { past?: string }).past === '1') };
    });

    app.post('/api/teams/:teamId/session-series', async request => {
        const userId = await requireUser(request);
        const { teamId } = request.params as { teamId: string };
        if (!UUID.test(teamId)) throw new ApiError(400, 'Invalid team id');
        await requireAdmin(teamId, userId);
        const s = readSeries(request.body);
        const { rows } = await pool.query(
            `insert into session_series (team_id, title, weekday, start_time, end_time, location, capacity, notes, starts_on, ends_on, created_by)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id::float8 as id`,
            [teamId, s.title, s.weekday, s.start_time, s.end_time, s.location, s.capacity, s.notes, s.starts_on, s.ends_on, userId]
        );
        await ensureSessions(teamId);
        void logActivity(request, { userId, action: 'create', entity: 'session_series', entityId: String(rows[0].id), teamId });
        return { data: rows[0] };
    });

    app.patch('/api/session-series/:id', async request => {
        const userId = await requireUser(request);
        const id = idParam(request.params);
        const teamId = await requireAdmin(await seriesTeam(id), userId);
        await updateSeries(id, teamId, readSeries(request.body), userId);
        void logActivity(request, { userId, action: 'update', entity: 'session_series', entityId: String(id), teamId });
        return { data: { id } };
    });

    app.delete('/api/session-series/:id', async request => {
        const userId = await requireUser(request);
        const id = idParam(request.params);
        const teamId = await requireAdmin(await seriesTeam(id), userId);
        await stopSeries(id, teamId, userId);
        void logActivity(request, { userId, action: 'delete', entity: 'session_series', entityId: String(id), teamId });
        return { data: { id } };
    });

    app.post('/api/sessions/:id/cancel', async request => {
        const userId = await requireUser(request);
        const id = idParam(request.params);
        const body = (request.body ?? {}) as { cancelled?: unknown; reason?: unknown };
        if (typeof body.cancelled !== 'boolean') throw new ApiError(400, 'cancelled must be true or false');
        const cancelled = body.cancelled;
        const reason = cancelled && typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) || null : null;
        const { rows: found } = await pool.query('select team_id from club_sessions where id = $1', [id]);
        const teamId = await requireAdmin(found[0]?.team_id, userId);
        const result = await inTransaction(async client => {
            const session = await lockSession(client, id);
            if (session.started) throw new ApiError(409, 'This session has already started', 'conflict');
            await client.query('update club_sessions set cancelled_at = case when $2 then now() end, cancel_reason = $3 where id = $1', [id, cancelled, reason]);
            return { session, people: session.cancelled === cancelled ? new Set<number>() : await signedUp(client, [id]) };
        });
        const { session, people } = result;
        await tell(teamId, people, {
            type: 'session_change', dedupeKey: `session_cancel:${id}:${Date.now()}`,
            title: cancelled ? `Cancelled: ${session.title}, ${shortDate(session.session_date)}` : `Back on: ${session.title}`,
            body: cancelled ? reason : `${whenLine(session)}. You are still signed up.`,
        }, userId);
        void logActivity(request, { userId, action: cancelled ? 'session.cancel' : 'session.reopen', entity: 'club_sessions', entityId: String(id), teamId });
        return { data: { id } };
    });

    app.put('/api/sessions/:id/rsvp', async request => {
        const userId = await requireUser(request);
        const id = idParam(request.params);
        const { status, player_id } = (request.body ?? {}) as { status?: unknown; player_id?: unknown };
        if (status !== 'going' && status !== 'not_going' && status !== null) throw new ApiError(400, 'Invalid status');
        const { rows: found } = await pool.query('select team_id from club_sessions where id = $1', [id]);
        const teamId: string | undefined = found[0]?.team_id;
        const rights = teamId ? await rightsIn(teamId, userId) : null;
        if (!teamId || !rights?.member) throw new ApiError(404, 'Session not found', 'not_found');

        const { rows: own } = await pool.query('select player_id from players where team_id = $1 and user_id = $2', [teamId, userId]);
        const mine = own[0] ? Number(own[0].player_id) : null;
        const playerId = player_id === undefined ? mine : Number(player_id);
        if (playerId === null) throw new ApiError(409, 'Choose which player you are first (My Profile)', 'no_player');
        if (playerId !== mine) {
            if (!rights.admin) throw new ApiError(403, 'You can only answer for yourself', '42501');
            const { rows } = await pool.query('select 1 from players where player_id = $1 and team_id = $2', [Number.isSafeInteger(playerId) ? playerId : 0, teamId]);
            if (!rows.length) throw new ApiError(404, 'Player not found', 'not_found');
        }

        const { before, after } = await inTransaction(async client => {
            const session = await lockSession(client, id);
            if (session.cancelled) throw new ApiError(409, 'This session is cancelled', 'conflict');
            if (session.started && !rights.admin) throw new ApiError(409, 'This session has already started', 'conflict');
            const before = await playersIn(client, [id]);
            if (status === null) await client.query('delete from session_rsvps where session_id = $1 and player_id = $2', [id, playerId]);
            else {
                // Repeating an answer keeps the place in line; coming back goes to the end.
                // clock_timestamp: now() is when the transaction started, before the wait for the lock
                await client.query(
                    `insert into session_rsvps (session_id, player_id, status, joined_at) values ($1, $2, $3, clock_timestamp())
                     on conflict (session_id, player_id) do update set status = excluded.status, joined_at = excluded.joined_at, checked_in_at = null
                     where session_rsvps.status <> excluded.status`,
                    [id, playerId, status]
                );
            }
            return { before, after: await playersIn(client, [id]) };
        });
        // The person who answered sees the result on screen; only others are told
        before.get(id)!.delete(playerId);
        after.get(id)!.delete(playerId);
        await tellMoved(before, after, userId).catch(err => console.error('session notification failed', err));
        void logActivity(request, { userId, action: 'session.rsvp', entity: 'club_sessions', entityId: String(id), teamId, details: { status, player_id: playerId } });
        return { data: { id } };
    });

    /**
     * For attendance and pairs: a session that is held, and an admin. With `forSelf`
     * also others in the team: `work` then gets the player they are, and must
     * refuse everything else.
     */
    async function changeSession(request: FastifyRequest, action: string, work: (client: PoolClient, session: SessionRow, self: { playerId: number | null } | null) => Promise<Record<string, unknown>>, forSelf = false) {
        const userId = await requireUser(request);
        const id = idParam(request.params);
        const { rows: found } = await pool.query('select team_id from club_sessions where id = $1', [id]);
        const rights = forSelf && found[0] ? await rightsIn(found[0].team_id, userId) : null;
        const onlySelf = !!rights?.member && !rights.admin;
        const teamId: string = onlySelf ? found[0].team_id : await requireAdmin(found[0]?.team_id, userId, 'Only team admins can take attendance and make pairs');
        const { rows: own } = onlySelf ? await pool.query('select player_id::float8 as player_id from players where team_id = $1 and user_id = $2', [teamId, userId]) : { rows: [] };
        const details = await inTransaction(async client => {
            const session = await lockSession(client, id);
            if (session.cancelled) throw new ApiError(409, 'This session is cancelled', 'conflict');
            return work(client, session, onlySelf ? { playerId: own[0]?.player_id ?? null } : null);
        });
        void logActivity(request, { userId, action, entity: 'club_sessions', entityId: String(id), teamId, details });
        return { data: { id } };
    }

    /** Different players of this team. */
    async function readPlayers(client: PoolClient, teamId: string, body: unknown): Promise<number[]> {
        const ids = ((body ?? {}) as { player_ids?: unknown }).player_ids;
        if (!Array.isArray(ids) || !ids.length || ids.length > 1000 || !ids.every(p => Number.isSafeInteger(p)) || new Set(ids).size !== ids.length) throw new ApiError(400, 'Invalid player_ids');
        const { rows } = await client.query('select 1 from players where team_id = $1 and player_id = any($2::bigint[])', [teamId, ids]);
        if (rows.length !== ids.length) throw new ApiError(404, 'Player not found', 'not_found');
        return ids;
    }

    app.put('/api/sessions/:id/attendance', request => changeSession(request, 'session.attendance', async (client, session, self) => {
        const { present } = (request.body ?? {}) as { present?: unknown };
        if (typeof present !== 'boolean') throw new ApiError(400, 'present must be true or false');
        if (!session.check_in) throw new ApiError(409, 'Attendance can be taken from the day of the session on', 'conflict');
        const ids = await readPlayers(client, session.team_id, request.body);
        if (self) {
            if (self.playerId === null) throw new ApiError(409, 'Choose which player you are first (My Profile)', 'no_player');
            if (ids.length !== 1 || ids[0] !== self.playerId) throw new ApiError(403, 'You can only mark yourself as present', '42501');
            if (!session.today) throw new ApiError(409, 'This session is over. Ask a team admin to correct the attendance.', 'conflict');
        }
        if (present) {
            // Someone who did not sign up is added at the end of the line, so nobody loses a spot
            await client.query(
                `insert into session_rsvps (session_id, player_id, status, joined_at, checked_in_at)
                 select $1, p, 'going', clock_timestamp(), clock_timestamp() from unnest($2::bigint[]) p
                 on conflict (session_id, player_id) do update set status = 'going',
                     joined_at = case when session_rsvps.status = 'going' then session_rsvps.joined_at else excluded.joined_at end,
                     checked_in_at = coalesce(session_rsvps.checked_in_at, excluded.checked_in_at)`,
                [session.id, ids]
            );
        } else await client.query('update session_rsvps set checked_in_at = null where session_id = $1 and player_id = any($2::bigint[])', [session.id, ids]);
        return { present, player_ids: ids };
    }, true));

    app.post('/api/sessions/:id/rounds', request => changeSession(request, 'session.pairs', async (client, session) => {
        const round = readRoundRequest(request.body);
        if (!session.check_in) throw new ApiError(409, 'Pairs can be made from the day of the session on', 'conflict');
        // Who is there; before anyone is marked, who has a spot
        const { rows } = await client.query('select player_id::float8 as player_id from session_rsvps where session_id = $1 and checked_in_at is not null', [session.id]);
        const players = rows.length ? rows.map(r => r.player_id as number) : [...(await playersIn(client, [session.id])).get(session.id)!];
        await saveRound(client, session, players, round);
        return { ...round };
    }));

    const roundParam = (request: FastifyRequest) => idParam({ id: (request.params as { no: string }).no });

    app.delete('/api/sessions/:id/rounds/:no', request => changeSession(request, 'session.pairs_delete', async (client, session) => {
        const round_no = roundParam(request);
        await deleteRound(client, session.id, round_no);
        return { round_no };
    }));

    app.post('/api/sessions/:id/rounds/:no/swap', request => changeSession(request, 'session.pairs_swap', async (client, session) => {
        const round_no = roundParam(request);
        const ids = await readPlayers(client, session.team_id, request.body);
        if (ids.length !== 2) throw new ApiError(400, 'Choose two players to swap');
        await swapPlayers(client, session.id, round_no, ids[0], ids[1]);
        return { round_no, player_ids: ids };
    }));
}
