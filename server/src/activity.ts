/**
 * Activity log: records who did what and when, for signed-in users and for
 * guests (visitors who are not signed in), and serves it to admins.
 *
 *   - sign-ups, sign-ins (and failed ones), sign-outs   -> auth.*
 *   - every write through /api/query                    -> create / update / delete
 *   - page views reported by the frontend               -> page.view
 *
 * Who is who (actor_type), decided at the time of the event:
 *   guest  : not signed in, known only by an anonymous visitor id cookie
 *   user   : signed in, but not an approved member of a team (e.g. waiting for approval)
 *   member : approved, active member of a team
 *   admin  : approved, active admin of a team
 *
 * Privacy: no passwords, no form values (only the names of changed columns),
 * IP addresses are shortened, and old rows are deleted after
 * ACTIVITY_RETENTION_DAYS (default 180).
 *
 * Who can read it: a team admin sees the activity of their own team (its
 * members, people who asked to join, and guests on its public tournament
 * pages). Emails listed in SYSTEM_ADMIN_EMAILS see everything, including
 * guests on the home / login pages and users without a team.
 *
 * Logging never fails a request: errors are written to the server log only.
 */
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { randomUUID } from 'node:crypto';
import { pool } from './db.js';
import { sessionUserId, requireUser } from './auth.js';
import { ApiError, type QueryRequest } from './query.js';
import { isSystemAdmin } from './systemAdmin.js';

const VISITOR_COOKIE = 'tt_vid';
const VISITOR_MAX_AGE = 60 * 60 * 24 * 365;
const RETENTION_DAYS = Math.max(1, Number(process.env.ACTIVITY_RETENTION_DAYS || 180));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ActorType = 'guest' | 'user' | 'member' | 'admin';

export interface ActivityEvent {
    action: string;
    entity?: string | null;
    entityId?: string | null;
    path?: string | null;
    details?: Record<string, unknown> | null;
    /** Overrides the team found from the user's membership. */
    teamId?: string | null;
    /** Overrides the user found from the session (e.g. sign-in, sign-up). */
    userId?: string | null;
    /** Overrides the actor type (e.g. a failed sign-in is a guest). */
    actorType?: ActorType;
}

/** 203.0.113.42 -> 203.0.113.0, 2001:db8:1:2:3::9 -> 2001:db8:1:: */
export function shortenIp(ip: string | undefined | null): string | null {
    if (!ip) return null;
    const v = ip.trim().replace(/^::ffff:/i, '');
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v)) return v.replace(/\.\d{1,3}$/, '.0');
    if (v.includes(':')) {
        const groups = v.split(':').filter(Boolean).slice(0, 3);
        return groups.length ? `${groups.join(':')}::` : null;
    }
    return null;
}

function clientIp(request: FastifyRequest): string | null {
    // Behind Cloudflare the real client is in CF-Connecting-IP.
    const cf = request.headers['cf-connecting-ip'];
    return shortenIp(typeof cf === 'string' ? cf : request.ip);
}

/** The anonymous visitor id from the cookie, or null. Never creates one. */
function visitorIdOf(request: FastifyRequest): string | null {
    const v = request.cookies[VISITOR_COOKIE];
    return v && UUID_RE.test(v) ? v : null;
}

/** The user's current team and role: an approved membership first, then a pending one. */
async function actorOf(userId: string | null): Promise<{ type: ActorType; teamId: string | null }> {
    if (!userId) return { type: 'guest', teamId: null };
    const { rows } = await pool.query(
        `select team_id, role, status = 'approved' and coalesce(is_active, true) as active
         from team_members where user_id = $1 and status <> 'rejected'
         order by (status = 'approved' and coalesce(is_active, true)) desc, (role = 'admin') desc, created_at desc
         limit 1`,
        [userId]
    );
    const m = rows[0];
    if (!m) return { type: 'user', teamId: null };
    if (!m.active) return { type: 'user', teamId: m.team_id };
    return { type: m.role === 'admin' ? 'admin' : 'member', teamId: m.team_id };
}

/** Records one event. Never throws. */
export async function logActivity(request: FastifyRequest, event: ActivityEvent): Promise<void> {
    try {
        const userId = event.userId !== undefined ? event.userId : await sessionUserId(request);
        const actor = await actorOf(userId);
        const ua = request.headers['user-agent'];
        await pool.query(
            `insert into activity_log
                (actor_type, user_id, visitor_id, team_id, action, entity, entity_id, path, ip, user_agent, details)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [
                event.actorType ?? actor.type,
                userId,
                visitorIdOf(request),
                event.teamId !== undefined && event.teamId !== null ? event.teamId : actor.teamId,
                event.action,
                event.entity ?? null,
                event.entityId ?? null,
                event.path ? event.path.slice(0, 300) : null,
                clientIp(request),
                typeof ua === 'string' ? ua.slice(0, 300) : null,
                event.details ? JSON.stringify(event.details) : null,
            ]
        );
    } catch (err) {
        request.log.warn({ err }, 'activity log write failed');
    }
}

// The live-match screen saves every few seconds: keep one row per minute
// for the same change, instead of one per save.
const recentWrites = new Map<string, number>();
const WRITE_DEDUPE_MS = 60_000;

function seenRecently(key: string): boolean {
    const now = Date.now();
    const last = recentWrites.get(key);
    if (recentWrites.size > 5000) {
        for (const [k, t] of recentWrites) if (now - t > WRITE_DEDUPE_MS) recentWrites.delete(k);
    }
    if (last && now - last < WRITE_DEDUPE_MS) return true;
    recentWrites.set(key, now);
    return false;
}

const WRITE_ACTIONS: Record<string, string> = { insert: 'create', upsert: 'save', update: 'update', delete: 'delete' };

/** Logs a successful write made through /api/query. */
export function logWrite(request: FastifyRequest, userId: string, req: QueryRequest, ids: unknown[]): void {
    const action = WRITE_ACTIONS[req.action];
    if (!action || ids.length === 0) return;
    const idText = ids.map(String);
    const first = Array.isArray(req.values) ? req.values[0] : req.values;
    const columns = action === 'update' && first ? Object.keys(first).slice(0, 30) : undefined;
    if (action !== 'create' && action !== 'delete') {
        const key = `${userId}|${action}|${req.table}|${idText.slice(0, 5).join(',')}|${columns?.join(',') ?? ''}`;
        if (seenRecently(key)) return;
    }
    void logActivity(request, {
        userId,
        action,
        entity: req.table,
        entityId: idText[0],
        // A new team has no membership yet: file its creation under the team itself.
        teamId: req.table === 'teams' ? idText[0] : null,
        details: {
            count: ids.length,
            ...(ids.length > 1 ? { ids: idText.slice(0, 20) } : {}),
            ...(columns ? { columns } : {}),
        },
    });
}

const PAGE_ENTITIES: [RegExp, string][] = [
    [/^\/dashboard\/matches\/(\d+)/, 'matches'],
    [/^\/dashboard\/live\/(\d+)/, 'matches'],
    [/^\/dashboard\/players\/(\d+)/, 'players'],
    [/^\/dashboard\/tournaments\/(\d+)/, 'tournaments'],
];

async function startPurge(app: FastifyInstance) {
    const purge = async () => {
        try {
            const { rowCount } = await pool.query(
                `delete from activity_log where occurred_at < now() - make_interval(days => $1)`,
                [RETENTION_DAYS]
            );
            if (rowCount) app.log.info({ rowCount }, 'old activity deleted');
        } catch (err) {
            app.log.warn({ err }, 'activity purge failed');
        }
    };
    await purge();
    setInterval(purge, 24 * 60 * 60 * 1000).unref();
}

/** Teams the user can see activity for; `all` for system admins. */
async function accessOf(userId: string): Promise<{ all: boolean; teams: { id: string; name: string }[] }> {
    const { rows } = await pool.query(
        `select t.id, t.name from team_members tm join teams t on t.id = tm.team_id
         where tm.user_id = $1 and tm.status = 'approved' and tm.role = 'admin' and coalesce(tm.is_active, true)
         order by t.name`,
        [userId]
    );
    const all = await isSystemAdmin(userId);
    let teams = rows;
    if (all) teams = (await pool.query('select id, name from teams order by name')).rows;
    return { all, teams };
}

function str(v: unknown): string | null {
    return typeof v === 'string' && v.trim() ? v.trim() : null;
}

export async function registerActivityRoutes(app: FastifyInstance) {
    await startPurge(app);

    // Page views, from everyone (signed in or not).
    app.post(
        '/api/activity/view',
        { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
        async (request: FastifyRequest, reply: FastifyReply) => {
            const body = (request.body ?? {}) as Record<string, unknown>;
            let path = String(body.path ?? '').split(/[?#]/)[0];
            if (!path.startsWith('/') || path.length > 200) throw new ApiError(400, 'Bad path');

            if (!visitorIdOf(request)) {
                const id = randomUUID();
                request.cookies[VISITOR_COOKIE] = id;
                reply.setCookie(VISITOR_COOKIE, id, {
                    path: '/',
                    httpOnly: true,
                    sameSite: 'lax',
                    secure: process.env.COOKIE_SECURE !== 'false',
                    maxAge: VISITOR_MAX_AGE,
                });
            }

            let entity: string | null = null;
            let entityId: string | null = null;
            let teamId: string | null = null;
            const pub = path.match(/^\/t\/([^/]+)/);
            if (pub) {
                // Public tournament link: keep the share token out of the log.
                path = '/t/:token';
                if (UUID_RE.test(pub[1])) {
                    const { rows } = await pool.query('select id, team_id from tournaments where public_token = $1', [pub[1]]);
                    if (rows[0]) {
                        entity = 'tournaments';
                        entityId = String(rows[0].id);
                        teamId = rows[0].team_id;
                    }
                }
            } else if (/^\/entry\//.test(path)) {
                // The link lets its holder withdraw the entry: never store it.
                path = '/entry/:token';
            } else {
                for (const [re, name] of PAGE_ENTITIES) {
                    const m = path.match(re);
                    if (m) {
                        entity = name;
                        entityId = m[1];
                        break;
                    }
                }
            }

            await logActivity(request, { action: 'page.view', path, entity, entityId, teamId });
            return { ok: true };
        }
    );

    // What the current user may see: drives the admin page and its menu item.
    app.get('/api/activity/access', async request => {
        const userId = await requireUser(request);
        const a = await accessOf(userId);
        return { data: { allowed: a.all || a.teams.length > 0, system: a.all, teams: a.teams } };
    });

    app.get('/api/activity', async request => {
        const userId = await requireUser(request);
        const access = await accessOf(userId);
        if (!access.all && access.teams.length === 0) throw new ApiError(403, 'Admins only', '42501');
        const qs = (request.query ?? {}) as Record<string, unknown>;

        const params: unknown[] = [];
        const p = (v: unknown) => {
            params.push(v);
            return `$${params.length}`;
        };
        const where: string[] = [];

        const team = str(qs.team);
        if (team === 'none') {
            if (!access.all) throw new ApiError(403, 'Not allowed', '42501');
            where.push('a.team_id is null');
        } else if (team) {
            if (!access.teams.some(t => t.id === team)) throw new ApiError(403, 'Not an admin of this team', '42501');
            where.push(`a.team_id = ${p(team)}::uuid`);
        } else if (!access.all) {
            where.push(`a.team_id = any(${p(access.teams.map(t => t.id))}::uuid[])`);
        }

        const actor = str(qs.actor);
        if (actor) {
            const list = actor.split(',').filter(x => ['guest', 'user', 'member', 'admin'].includes(x));
            if (list.length) where.push(`a.actor_type = any(${p(list)}::text[])`);
        }
        const kind = str(qs.kind);
        if (kind === 'auth') where.push(`a.action like 'auth.%'`);
        else if (kind === 'view') where.push(`a.action = 'page.view'`);
        else if (kind === 'change') where.push(`a.action in ('create', 'save', 'update', 'delete')`);
        else if (kind === 'admin') where.push(`(a.action like 'team.%' or a.action like 'system.%')`);
        else if (kind) where.push(`a.action = ${p(kind)}`);

        const person = str(qs.user);
        if (person && UUID_RE.test(person)) where.push(`a.user_id = ${p(person)}::uuid`);
        const visitor = str(qs.visitor);
        if (visitor && UUID_RE.test(visitor)) where.push(`a.visitor_id = ${p(visitor)}::uuid`);

        const from = str(qs.from);
        const to = str(qs.to);
        const days = Math.min(Math.max(Number(qs.days) || 30, 1), 366);
        if (from && /^\d{4}-\d{2}-\d{2}/.test(from)) where.push(`a.occurred_at >= ${p(from)}::timestamptz`);
        else where.push(`a.occurred_at >= now() - make_interval(days => ${p(days)})`);
        if (to && /^\d{4}-\d{2}-\d{2}/.test(to)) where.push(`a.occurred_at < ${p(to)}::timestamptz`);

        const cond = where.length ? `where ${where.join(' and ')}` : '';
        const limit = Math.min(Math.max(Number(qs.limit) || 50, 1), 200);
        const offset = Math.max(Number(qs.offset) || 0, 0);
        const tz = str(qs.tz) && /^[A-Za-z_]+(\/[A-Za-z_+-]+)*$/.test(String(qs.tz)) ? String(qs.tz) : 'UTC';

        const showEmail = access.all;
        const eventsSql = `
            select a.id, a.occurred_at, a.actor_type, a.user_id, a.visitor_id, a.team_id, t.name as team_name,
                   a.action, a.entity, a.entity_id, a.path, a.ip, a.user_agent, a.details,
                   coalesce(pr.full_name, u.full_name) as user_name,
                   coalesce(tp.full_name, tu.full_name, tu.email::text) as target_name
                   ${showEmail ? ', u.email::text as user_email, tu.email::text as target_email' : ''}
            from activity_log a
            left join app_users u on u.id = a.user_id
            left join profiles pr on pr.id = a.user_id
            left join teams t on t.id = a.team_id
            -- Member and account admin actions name the person they changed.
            left join app_users tu on tu.id = nullif(a.details->>'target_user_id', '')::uuid
            left join profiles tp on tp.id = tu.id
            ${cond}
            order by a.occurred_at desc, a.id desc
            limit ${limit} offset ${offset}`;
        const summarySql = `
            select count(*)::int as total,
                   count(*) filter (where a.action = 'page.view')::int as page_views,
                   count(*) filter (where a.action in ('create', 'save', 'update', 'delete'))::int as changes,
                   count(*) filter (where a.action = 'auth.login')::int as logins,
                   count(*) filter (where a.action = 'auth.login_failed')::int as failed_logins,
                   count(distinct a.user_id)::int as people,
                   count(distinct a.visitor_id) filter (where a.user_id is null)::int as guests
            from activity_log a ${cond}`;
        const byActorSql = `select a.actor_type, count(*)::int as n from activity_log a ${cond} group by 1`;
        const byDaySql = `
            select to_char(date_trunc('day', a.occurred_at at time zone '${tz}'), 'YYYY-MM-DD') as day,
                   a.actor_type, count(*)::int as n
            from activity_log a ${cond} group by 1, 2 order by 1`;
        const topPagesSql = `
            select a.path, count(*)::int as n from activity_log a
            ${cond ? `${cond} and` : 'where'} a.action = 'page.view'
            group by 1 order by 2 desc limit 10`;
        const topPeopleSql = `
            select a.user_id, coalesce(pr.full_name, u.full_name) as user_name, ${showEmail ? 'u.email::text as user_email,' : ''}
                   (array_agg(a.actor_type order by a.occurred_at desc))[1] as actor_type, count(*)::int as n, max(a.occurred_at) as last_seen
            from activity_log a
            left join app_users u on u.id = a.user_id
            left join profiles pr on pr.id = a.user_id
            ${cond ? `${cond} and` : 'where'} a.user_id is not null
            group by 1, 2${showEmail ? ', 3' : ''} order by n desc limit 10`;

        const [events, total, byActor, byDay, topPages, topPeople] = await Promise.all([
            pool.query(eventsSql, params),
            pool.query(summarySql, params),
            pool.query(byActorSql, params),
            pool.query(byDaySql, params),
            pool.query(topPagesSql, params),
            pool.query(topPeopleSql, params),
        ]);
        const summary = total.rows[0];
        summary.by_actor = Object.fromEntries(byActor.rows.map(r => [r.actor_type, r.n]));
        return {
            data: {
                events: events.rows,
                summary,
                by_day: byDay.rows,
                top_pages: topPages.rows,
                top_people: topPeople.rows,
                access: { system: access.all, teams: access.teams },
            },
        };
    });
}
