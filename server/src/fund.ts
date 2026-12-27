/**
 * The club fund: money in and out, and who has paid what they owe. It only keeps
 * track; people pay outside the app and an admin marks them as paid.
 *
 *   GET    /api/teams/:teamId/fund          balance, transactions, dues and what you owe
 *   POST   /api/teams/:teamId/fund/entries  { kind: 'income' | 'expense', entry_date, amount_cents, description }
 *   PATCH  /api/fund/entries/:id            the same fields
 *   DELETE /api/fund/entries/:id
 *   POST   /api/teams/:teamId/fund/dues     { title, due_date, notes, player_ids, amount_cents } amount for each person
 *   PATCH  /api/fund/dues/:id               { title, due_date, notes }
 *   DELETE /api/fund/dues/:id               only while nobody has paid
 *   POST   /api/fund/dues/:id/people        { player_ids, amount_cents } more people
 *   POST   /api/fund/dues/:id/remind        tells those who have not paid, at most once a day
 *   PATCH  /api/fund/charges/:id            { paid_on: date | null } or { amount_cents } while not paid
 *   DELETE /api/fund/charges/:id            only while not paid
 *
 * Everyone in the team, viewers included, reads the balance, the transactions and
 * their own dues. Only admins change things and see who has not paid.
 */
import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { pool } from './db.js';
import { ApiError } from './query.js';
import { requireUser } from './auth.js';
import { logActivity } from './activity.js';
import { notify } from './notify.js';
import { linkedUsers, localParts, shortDate } from './notifyData.js';
import { idParam, inTransaction, isDate, rightsIn, UUID } from './sessions.js';

const MAX_CENTS = 100_000_00;
const LINK = '/dashboard/fund';

interface Charge {
    id: number;
    dues_id: number;
    player_id: number | null;
    name: string;
    amount_cents: number;
    paid_on: string | null;
}

interface Dues {
    id: number;
    team_id: string;
    title: string;
    due_date: string | null;
    notes: string | null;
}

const DUES_COLUMNS = "id::float8 as id, team_id, title, to_char(due_date, 'YYYY-MM-DD') as due_date, notes";

// ---------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------
async function readFund(teamId: string, userId: string, admin: boolean) {
    const { rows: me } = await pool.query('select player_id::float8 as player_id, full_name as name from players where team_id = $1 and user_id = $2', [teamId, userId]);
    const { rows: entries } = await pool.query(
        `select e.id::float8 as id, e.kind, to_char(e.entry_date, 'YYYY-MM-DD') as date, e.amount_cents, e.description,
                ${admin ? "coalesce(nullif(u.full_name, ''), u.email::text)" : 'null'} as recorded_by
         from fund_entries e left join app_users u on u.id = e.recorded_by
         where e.team_id = $1 order by e.entry_date desc, e.id desc`,
        [teamId]
    );
    const { rows: dues } = await pool.query<Dues>(`select ${DUES_COLUMNS} from fund_dues where team_id = $1 order by created_at desc, id desc`, [teamId]);
    const { rows: charges } = await pool.query<Charge>(
        `select c.id::float8 as id, c.dues_id::float8 as dues_id, c.player_id::float8 as player_id, coalesce(p.full_name, c.player_name) as name,
                c.amount_cents, to_char(c.paid_on, 'YYYY-MM-DD') as paid_on
         from fund_charges c join fund_dues d on d.id = c.dues_id left join players p on p.player_id = c.player_id
         where d.team_id = $1 order by lower(coalesce(p.full_name, c.player_name)), c.id`,
        [teamId]
    );
    const sum = (list: { amount_cents: number }[]) => list.reduce((total, x) => total + x.amount_cents, 0);

    // One line per day for the payments of each dues, so the transactions add up to the balance
    const payments = dues.flatMap(d => {
        const days = new Map<string, Charge[]>();
        for (const c of charges) if (c.dues_id === d.id && c.paid_on) days.set(c.paid_on, [...(days.get(c.paid_on) ?? []), c]);
        return [...days].map(([date, paid]) => ({
            id: null, kind: 'dues' as const, date, amount_cents: sum(paid), description: d.title, recorded_by: null, dues_id: d.id, people: paid.length,
        }));
    });
    const transactions = [...entries, ...payments].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    return {
        balance_cents: transactions.reduce((total, t) => total + (t.kind === 'expense' ? -t.amount_cents : t.amount_cents), 0),
        me: me[0] ?? null,
        transactions,
        dues: dues.map(({ team_id: _, ...d }) => {
            const all = charges.filter(c => c.dues_id === d.id);
            const paid = all.filter(c => c.paid_on);
            const mine = me[0] && all.find(c => c.player_id === me[0].player_id);
            return {
                ...d,
                people: all.length,
                paid: paid.length,
                total_cents: sum(all),
                paid_cents: sum(paid),
                mine: mine ? { amount_cents: mine.amount_cents, paid_on: mine.paid_on } : null,
                charges: admin ? all.map(({ dues_id: _, ...c }) => c) : null,
            };
        }),
    };
}

// ---------------------------------------------------------------------
// Checking input and rights
// ---------------------------------------------------------------------
type Body = Record<string, unknown>;

/** 404 for people outside the team, so ids don't leak. */
async function requireAdmin(teamId: string | undefined, userId: string): Promise<string> {
    const rights = teamId ? await rightsIn(teamId, userId) : null;
    if (!teamId || !rights?.member) throw new ApiError(404, 'Not found in the club fund', 'not_found');
    if (!rights.admin) throw new ApiError(403, 'Only team admins can change the club fund', '42501');
    return teamId;
}

const teamParam = (params: unknown): string => {
    const { teamId } = params as { teamId: string };
    if (!UUID.test(teamId)) throw new ApiError(404, 'Team not found', 'not_found');
    return teamId;
};

const teamOf = {
    entry: 'select team_id from fund_entries where id = $1',
    dues: 'select team_id from fund_dues where id = $1',
    charge: 'select d.team_id from fund_charges c join fund_dues d on d.id = c.dues_id where c.id = $1',
};
const teamFor = async (what: keyof typeof teamOf, id: number): Promise<string | undefined> => (await pool.query(teamOf[what], [id])).rows[0]?.team_id;

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) || null : null);

function amount(v: unknown): number {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > MAX_CENTS) throw new ApiError(400, 'Enter an amount between $0.01 and $100,000');
    return v;
}

function readEntry(body: unknown) {
    const b = (body ?? {}) as Body;
    if (b.kind !== 'income' && b.kind !== 'expense') throw new ApiError(400, 'Choose money in or money out');
    if (!isDate(b.entry_date)) throw new ApiError(400, 'Choose a date');
    const description = text(b.description, 200);
    if (!description) throw new ApiError(400, 'Say what the money was for');
    return [b.kind, b.entry_date, amount(b.amount_cents), description];
}

function readDues(body: unknown) {
    const b = (body ?? {}) as Body;
    const title = text(b.title, 100);
    if (!title) throw new ApiError(400, 'Say what people pay for');
    const due = b.due_date == null || b.due_date === '' ? null : b.due_date;
    if (due !== null && !isDate(due)) throw new ApiError(400, 'Choose a date');
    return [title, due, text(b.notes, 1000)];
}

function readPlayers(v: unknown): number[] {
    const ok = Array.isArray(v) && v.length > 0 && v.length <= 1000 && v.every(id => Number.isSafeInteger(id) && id > 0) && new Set(v).size === v.length;
    if (!ok) throw new ApiError(400, 'Choose who pays');
    return v as number[];
}

/** People who are already in it are left as they are. Returns the new charges. */
async function addPeople(client: PoolClient, duesId: number, teamId: string, playerIds: number[], cents: number): Promise<number[]> {
    const { rows: found } = await client.query('select count(*)::int as n from players where team_id = $1 and player_id = any($2::bigint[])', [teamId, playerIds]);
    if (found[0].n !== playerIds.length) throw new ApiError(404, 'Player not found', 'not_found');
    const { rows } = await client.query(
        `insert into fund_charges (dues_id, player_id, player_name, amount_cents)
         select $1, player_id, full_name, $3 from players where player_id = any($2::bigint[])
         on conflict (dues_id, player_id) do nothing returning id::float8 as id`,
        [duesId, playerIds, cents]
    );
    return rows.map(r => r.id);
}

/** Locked, so nobody is marked as paid while it is being changed or removed. */
async function lockDues(client: PoolClient, id: number): Promise<Dues> {
    const { rows } = await client.query<Dues>(`select ${DUES_COLUMNS} from fund_dues where id = $1 for update`, [id]);
    if (!rows[0]) throw new ApiError(404, 'Not found in the club fund', 'not_found');
    return rows[0];
}

/** The charge, with its dues locked. */
async function lockCharge(client: PoolClient, id: number): Promise<{ dues_id: number; paid: boolean }> {
    const { rows: of } = await client.query('select dues_id::float8 as dues_id from fund_charges where id = $1', [id]);
    if (of[0]) await lockDues(client, of[0].dues_id);
    const { rows } = await client.query('select dues_id::float8 as dues_id, paid_on is not null as paid from fund_charges where id = $1', [id]);
    if (!rows[0]) throw new ApiError(404, 'Not found in the club fund', 'not_found');
    return rows[0];
}

// ---------------------------------------------------------------------
// Telling people
// ---------------------------------------------------------------------
const money = (cents: number) => `$${(cents / 100).toLocaleString('en-CA', { minimumFractionDigits: 2 })}`;

/** Tells people what they have to pay; `reminder` = again, once a day. Returns how many were told. Never throws. */
async function tellToPay(duesId: number, only: number[] | null, reminder: boolean): Promise<number> {
    try {
        const { rows: dues } = await pool.query<Dues>(`select ${DUES_COLUMNS} from fund_dues where id = $1`, [duesId]);
        if (!dues[0]) return 0;
        const { title, team_id, due_date, notes } = dues[0];
        const { rows: charges } = await pool.query<{ id: number; player_id: number; amount_cents: number }>(
            `select id::float8 as id, player_id::float8 as player_id, amount_cents from fund_charges
             where dues_id = $1 and paid_on is null and player_id is not null and ($2::bigint[] is null or id = any($2::bigint[]))`,
            [duesId, only]
        );
        const users = await linkedUsers(charges.map(c => c.player_id));
        return await notify(charges.filter(c => users.has(c.player_id)).map(c => ({
            userId: users.get(c.player_id)!,
            teamId: team_id,
            type: 'fund_due' as const,
            dedupeKey: reminder ? `fund_remind:${c.id}:${localParts().date}` : `fund_due:${c.id}`,
            replaceUnread: !reminder, // a corrected amount
            title: `${reminder ? 'Still to pay' : 'To pay'}: ${title}, ${money(c.amount_cents)}`,
            body: [due_date && `By ${shortDate(due_date)}.`, notes].filter(Boolean).join(' ') || null,
            link: LINK,
        })));
    } catch (err) {
        console.error('fund notification failed', err);
        return 0;
    }
}

// ---------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------
export async function registerFundRoutes(app: FastifyInstance) {
    app.get('/api/teams/:teamId/fund', async request => {
        const userId = await requireUser(request);
        const teamId = teamParam(request.params);
        const { member, admin } = await rightsIn(teamId, userId);
        if (!member) throw new ApiError(404, 'Team not found', 'not_found');
        return { data: await readFund(teamId, userId, admin) };
    });

    app.post('/api/teams/:teamId/fund/entries', async request => {
        const userId = await requireUser(request);
        const teamId = await requireAdmin(teamParam(request.params), userId);
        const { rows } = await pool.query(
            `insert into fund_entries (team_id, recorded_by, kind, entry_date, amount_cents, description)
             values ($1, $2, $3, $4, $5, $6) returning id::float8 as id`,
            [teamId, userId, ...readEntry(request.body)]
        );
        void logActivity(request, { userId, action: 'create', entity: 'fund_entries', entityId: String(rows[0].id), teamId });
        return { data: rows[0] };
    });

    app.patch('/api/fund/entries/:id', async request => {
        const userId = await requireUser(request);
        const id = idParam(request.params);
        const teamId = await requireAdmin(await teamFor('entry', id), userId);
        await pool.query('update fund_entries set recorded_by = $2, kind = $3, entry_date = $4, amount_cents = $5, description = $6 where id = $1',
            [id, userId, ...readEntry(request.body)]);
        void logActivity(request, { userId, action: 'update', entity: 'fund_entries', entityId: String(id), teamId });
        return { data: { id } };
    });

    app.delete('/api/fund/entries/:id', async request => {
        const userId = await requireUser(request);
        const id = idParam(request.params);
        const teamId = await requireAdmin(await teamFor('entry', id), userId);
        await pool.query('delete from fund_entries where id = $1', [id]);
        void logActivity(request, { userId, action: 'delete', entity: 'fund_entries', entityId: String(id), teamId });
        return { data: { id } };
    });

    app.post('/api/teams/:teamId/fund/dues', async request => {
        const userId = await requireUser(request);
        const teamId = await requireAdmin(teamParam(request.params), userId);
        const body = (request.body ?? {}) as Body;
        const dues = readDues(body);
        const players = readPlayers(body.player_ids);
        const cents = amount(body.amount_cents);
        const id = await inTransaction(async client => {
            const { rows } = await client.query('insert into fund_dues (team_id, created_by, title, due_date, notes) values ($1, $2, $3, $4, $5) returning id::float8 as id', [teamId, userId, ...dues]);
            await addPeople(client, rows[0].id, teamId, players, cents);
            return rows[0].id as number;
        });
        await tellToPay(id, null, false);
        void logActivity(request, { userId, action: 'create', entity: 'fund_dues', entityId: String(id), teamId });
        return { data: { id } };
    });

    app.patch('/api/fund/dues/:id', async request => {
        const userId = await requireUser(request);
        const id = idParam(request.params);
        const teamId = await requireAdmin(await teamFor('dues', id), userId);
        await pool.query('update fund_dues set title = $2, due_date = $3, notes = $4 where id = $1', [id, ...readDues(request.body)]);
        void logActivity(request, { userId, action: 'update', entity: 'fund_dues', entityId: String(id), teamId });
        return { data: { id } };
    });

    app.delete('/api/fund/dues/:id', async request => {
        const userId = await requireUser(request);
        const id = idParam(request.params);
        const teamId = await requireAdmin(await teamFor('dues', id), userId);
        await inTransaction(async client => {
            await lockDues(client, id);
            const { rows } = await client.query('select 1 from fund_charges where dues_id = $1 and paid_on is not null limit 1', [id]);
            if (rows.length) throw new ApiError(409, 'Someone has already paid. Undo the payments first.', 'conflict');
            await client.query('delete from fund_dues where id = $1', [id]);
        });
        void logActivity(request, { userId, action: 'delete', entity: 'fund_dues', entityId: String(id), teamId });
        return { data: { id } };
    });

    app.post('/api/fund/dues/:id/people', async request => {
        const userId = await requireUser(request);
        const id = idParam(request.params);
        const teamId = await requireAdmin(await teamFor('dues', id), userId);
        const body = (request.body ?? {}) as Body;
        const players = readPlayers(body.player_ids);
        const cents = amount(body.amount_cents);
        const added = await inTransaction(async client => {
            await lockDues(client, id);
            return addPeople(client, id, teamId, players, cents);
        });
        await tellToPay(id, added, false);
        void logActivity(request, { userId, action: 'fund.add_people', entity: 'fund_dues', entityId: String(id), teamId });
        return { data: { id } };
    });

    app.post('/api/fund/dues/:id/remind', async request => {
        const userId = await requireUser(request);
        const id = idParam(request.params);
        const teamId = await requireAdmin(await teamFor('dues', id), userId);
        const told = await tellToPay(id, null, true);
        void logActivity(request, { userId, action: 'fund.remind', entity: 'fund_dues', entityId: String(id), teamId });
        return { data: { told } };
    });

    app.patch('/api/fund/charges/:id', async request => {
        const userId = await requireUser(request);
        const id = idParam(request.params);
        const teamId = await requireAdmin(await teamFor('charge', id), userId);
        const body = (request.body ?? {}) as Body;
        if (body.paid_on !== undefined) {
            const paidOn = body.paid_on;
            if (paidOn !== null && !isDate(paidOn)) throw new ApiError(400, 'Choose a date');
            const changed = await inTransaction(async client => {
                const { paid } = await lockCharge(client, id);
                // Two admins marking the same payment: the first date stays
                if (paid === (paidOn !== null)) return false;
                await client.query('update fund_charges set paid_on = $2, recorded_by = $3 where id = $1', [id, paidOn, userId]);
                return true;
            });
            if (changed) void logActivity(request, { userId, action: paidOn ? 'fund.paid' : 'fund.unpaid', entity: 'fund_charges', entityId: String(id), teamId });
            return { data: { id } };
        }
        const cents = amount(body.amount_cents);
        const duesId = await inTransaction(async client => {
            const { paid, dues_id } = await lockCharge(client, id);
            if (paid) throw new ApiError(409, 'This is already paid. Undo the payment first.', 'conflict');
            await client.query('update fund_charges set amount_cents = $2 where id = $1', [id, cents]);
            return dues_id;
        });
        await tellToPay(duesId, [id], false);
        void logActivity(request, { userId, action: 'update', entity: 'fund_charges', entityId: String(id), teamId });
        return { data: { id } };
    });

    app.delete('/api/fund/charges/:id', async request => {
        const userId = await requireUser(request);
        const id = idParam(request.params);
        const teamId = await requireAdmin(await teamFor('charge', id), userId);
        await inTransaction(async client => {
            if ((await lockCharge(client, id)).paid) throw new ApiError(409, 'This is already paid. Undo the payment first.', 'conflict');
            await client.query('delete from fund_charges where id = $1', [id]);
        });
        void logActivity(request, { userId, action: 'delete', entity: 'fund_charges', entityId: String(id), teamId });
        return { data: { id } };
    });
}
