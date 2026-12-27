/**
 * Notifications: the in-app list (bell), per-person preferences, and the
 * emails that go with them.
 *
 *  - notify() writes one row per person; (user_id, dedupe_key) is unique, so the
 *    same event never notifies twice, even after a restart or a retry.
 *  - Emails are not sent here: rows get email_status 'pending' and the worker
 *    (notifyWorker.ts) sends them one by one through mail.ts.
 *  - Each email carries a signed unsubscribe link (no sign-in needed) and a
 *    List-Unsubscribe header for one-click unsubscribe in mail apps.
 */
import type { FastifyInstance } from 'fastify';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { pool } from './db.js';
import { ApiError } from './query.js';
import { requireUser } from './auth.js';
import { mailEnabled } from './mail.js';

export type NotificationType =
    | 'match_result'
    | 'match_dispute'
    | 'rank_change'
    | 'tournament_new'
    | 'tournament_soon'
    | 'tournament_entry'
    | 'tournament_status'
    | 'match_called'
    | 'tournament_results'
    | 'session_ask'
    | 'session_soon'
    | 'session_change'
    | 'fund_due'
    | 'team_joined'
    | 'join_request'
    | 'digest_weekly'
    | 'digest_monthly'
    | 'digest_yearly';

export interface TypeInfo {
    type: NotificationType;
    label: string;
    description: string;
    /** Defaults when the person has not chosen. null = channel not offered. */
    inApp: boolean | null;
    email: boolean | null;
    adminOnly?: boolean;
}

export const TYPES: TypeInfo[] = [
    { type: 'match_result', label: 'Your match results', description: 'When a result is saved for a match you played.', inApp: true, email: true },
    { type: 'match_dispute', label: 'Reported results', description: 'When a player says a result you entered is wrong (team admins: any result), and what was decided.', inApp: true, email: true },
    { type: 'rank_change', label: 'Ranking changes', description: 'When your place in the team ranking goes up or down.', inApp: true, email: false },
    { type: 'tournament_new', label: 'New tournaments', description: 'When your team creates a tournament.', inApp: true, email: false },
    { type: 'tournament_soon', label: 'Tournament reminders', description: 'The day before a tournament you are entered in.', inApp: true, email: true },
    { type: 'tournament_entry', label: 'New registrations', description: 'When someone registers for a tournament you organise.', inApp: true, email: false },
    { type: 'tournament_status', label: 'Your tournament entries', description: 'When your entry is confirmed, on the waiting list or withdrawn.', inApp: true, email: true },
    { type: 'match_called', label: 'Court calls', description: 'When your tournament match is sent to a court.', inApp: true, email: false },
    { type: 'tournament_results', label: 'Tournament results', description: 'When the final results of a team tournament are published.', inApp: true, email: true },
    { type: 'session_ask', label: 'Coming to the next session?', description: 'Two days before a club session you have not answered.', inApp: true, email: false },
    { type: 'session_soon', label: 'Session reminders', description: 'The day before a club session you signed up for.', inApp: true, email: true },
    { type: 'session_change', label: 'Session changes', description: 'When a session you signed up for changes or is cancelled, or you get a spot from the waiting list.', inApp: true, email: true },
    { type: 'fund_due', label: 'Club fund', description: 'When you are asked to pay something to the club, and reminders.', inApp: true, email: true },
    { type: 'team_joined', label: 'Team membership', description: 'When you are added to a team or your request is approved.', inApp: true, email: true },
    { type: 'join_request', label: 'Join requests', description: 'When someone asks to join your team (team admins).', inApp: true, email: true, adminOnly: true },
    { type: 'digest_weekly', label: 'Weekly summary', description: 'Every Monday: your matches, ranking and what is coming up.', inApp: null, email: true },
    { type: 'digest_monthly', label: 'Monthly summary', description: 'On the 1st of each month: the month in review.', inApp: null, email: false },
    { type: 'digest_yearly', label: 'Year in review', description: 'On 1 January: your year on court.', inApp: null, email: true },
];
const TYPE_MAP = new Map(TYPES.map(t => [t.type, t]));
export const isType = (t: unknown): t is NotificationType => typeof t === 'string' && TYPE_MAP.has(t as NotificationType);

export const appUrl = () => (process.env.APP_URL || '').replace(/\/$/, '');

export interface Prefs {
    inApp: boolean;
    email: boolean;
}

/** Preferences of several people for one type, defaults filled in. */
export async function prefsFor(userIds: string[], type: NotificationType): Promise<Map<string, Prefs>> {
    const info = TYPE_MAP.get(type)!;
    const out = new Map<string, Prefs>();
    for (const id of userIds) out.set(id, { inApp: !!info.inApp, email: !!info.email });
    if (!userIds.length) return out;
    const { rows } = await pool.query('select user_id, in_app, email from notification_prefs where type = $1 and user_id = any($2::uuid[])', [
        type,
        userIds,
    ]);
    for (const r of rows) {
        out.set(r.user_id, { inApp: info.inApp === null ? false : r.in_app, email: info.email === null ? false : r.email });
    }
    return out;
}

export interface NewNotification {
    userId: string;
    teamId?: string | null;
    type: NotificationType;
    dedupeKey: string;
    title: string;
    body?: string | null;
    /** App path, e.g. /dashboard/matches/12 */
    link?: string | null;
    data?: Record<string, unknown> | null;
    /** Replace an existing *unread* notification with the same key instead of keeping the first one. */
    replaceUnread?: boolean;
}

/**
 * Notify people, following their preferences. Returns how many rows were written.
 * Locked accounts get nothing.
 */
export async function notify(items: NewNotification[]): Promise<number> {
    if (!items.length) return 0;
    const byType = new Map<NotificationType, NewNotification[]>();
    for (const n of items) byType.set(n.type, [...(byType.get(n.type) ?? []), n]);
    const userIds = [...new Set(items.map(n => n.userId))];
    const { rows: locked } = await pool.query('select id from app_users where id = any($1::uuid[]) and locked_at is not null', [userIds]);
    const lockedSet = new Set(locked.map(r => r.id as string));
    const canMail = mailEnabled();
    let written = 0;
    for (const [type, list] of byType) {
        const prefs = await prefsFor([...new Set(list.map(n => n.userId))], type);
        for (const n of list) {
            if (lockedSet.has(n.userId)) continue;
            const p = prefs.get(n.userId)!;
            if (!p.inApp && !p.email) continue;
            const emailStatus = p.email && canMail ? 'pending' : 'none';
            const values = [n.userId, n.teamId ?? null, type, n.dedupeKey, n.title.slice(0, 300), n.body?.slice(0, 2000) ?? null, n.link ?? null,
                n.data ? JSON.stringify(n.data) : null, p.inApp, emailStatus];
            const conflict = n.replaceUnread
                ? `on conflict (user_id, dedupe_key) do update set title = excluded.title, body = excluded.body, link = excluded.link,
                       data = excluded.data, created_at = now(), in_app = excluded.in_app,
                       email_status = case when notifications.email_status in ('sent', 'sending') then notifications.email_status else excluded.email_status end
                   where notifications.read_at is null`
                : 'on conflict (user_id, dedupe_key) do nothing';
            const res = await pool.query(
                `insert into notifications (user_id, team_id, type, dedupe_key, title, body, link, data, in_app, email_status)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ${conflict}`,
                values
            );
            written += res.rowCount ?? 0;
        }
    }
    return written;
}

// ---------------------------------------------------------------------
// Unsubscribe links: HMAC of user and type, so they work without signing in
// ---------------------------------------------------------------------
function unsubSecret(): string {
    return `unsubscribe:${process.env.JWT_SECRET}`;
}
export function unsubscribeSig(userId: string, type: string): string {
    return createHmac('sha256', unsubSecret()).update(`${userId}:${type}`).digest('base64url').slice(0, 32);
}
export function unsubscribeUrl(userId: string, type: NotificationType | 'all'): string {
    return `${appUrl()}/api/notifications/unsubscribe?u=${userId}&t=${type}&s=${unsubscribeSig(userId, type)}`;
}
function checkSig(userId: string, type: string, sig: string): boolean {
    const want = Buffer.from(unsubscribeSig(userId, type));
    const got = Buffer.from(sig);
    return want.length === got.length && timingSafeEqual(want, got);
}

async function setEmailOff(userId: string, type: NotificationType | 'all') {
    const types = type === 'all' ? TYPES.filter(t => t.email !== null).map(t => t.type) : [type];
    for (const t of types) {
        const info = TYPE_MAP.get(t)!;
        await pool.query(
            `insert into notification_prefs (user_id, type, in_app, email) values ($1, $2, $3, false)
             on conflict (user_id, type) do update set email = false, updated_at = now()`,
            [userId, t, !!info.inApp]
        );
    }
}

function page(title: string, inner: string): string {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><meta name="robots" content="noindex"></head>
<body style="margin:0;background:#f3f4f6;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111827">
<div style="max-width:440px;margin:48px auto;background:#fff;border-radius:16px;padding:28px;box-shadow:0 1px 3px rgba(0,0,0,.08)">
<div style="font-weight:800;color:#132d24;font-size:18px;margin-bottom:12px">TennisTrack</div>${inner}</div></body></html>`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function registerNotificationRoutes(app: FastifyInstance) {
    // Mail apps' one-click unsubscribe posts "List-Unsubscribe=One-Click" as a form;
    // the unsubscribe route reads only its query string, so the body is kept as text.
    if (!app.hasContentTypeParser('application/x-www-form-urlencoded')) {
        app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 4096 }, (_req, body, done) => done(null, body));
    }

    // Latest notifications and the unread count
    app.get('/api/notifications', async request => {
        const userId = await requireUser(request);
        const qs = request.query as Record<string, string | undefined>;
        const limit = Math.min(Math.max(Number(qs.limit) || 20, 1), 100);
        const before = Number(qs.before) || null;
        const { rows } = await pool.query(
            `select id, type, title, body, link, data, created_at, read_at from notifications
             where user_id = $1 and in_app and ($2::bigint is null or id < $2)
             order by id desc limit $3`,
            [userId, before, limit]
        );
        const { rows: c } = await pool.query('select count(*)::int as n from notifications where user_id = $1 and in_app and read_at is null', [userId]);
        return { data: { items: rows, unread: c[0].n } };
    });

    app.get('/api/notifications/unread-count', async request => {
        const userId = await requireUser(request);
        const { rows } = await pool.query('select count(*)::int as n from notifications where user_id = $1 and in_app and read_at is null', [userId]);
        return { data: { unread: rows[0].n } };
    });

    // Mark some (ids) or all as read
    app.post('/api/notifications/read', async request => {
        const userId = await requireUser(request);
        const body = (request.body ?? {}) as { ids?: unknown; all?: unknown };
        if (body.all === true) {
            await pool.query('update notifications set read_at = now() where user_id = $1 and read_at is null', [userId]);
        } else {
            const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 200) : [];
            if (!ids.length) throw new ApiError(400, 'ids or all is required');
            await pool.query('update notifications set read_at = now() where user_id = $1 and id = any($2::bigint[]) and read_at is null', [userId, ids]);
        }
        const { rows } = await pool.query('select count(*)::int as n from notifications where user_id = $1 and in_app and read_at is null', [userId]);
        return { data: { unread: rows[0].n } };
    });

    // Preferences, with the player this account is linked to (for "your" results)
    app.get('/api/notifications/prefs', async request => {
        const userId = await requireUser(request);
        const { rows: saved } = await pool.query('select type, in_app, email from notification_prefs where user_id = $1', [userId]);
        const byType = new Map(saved.map(r => [r.type, r]));
        const { rows: adm } = await pool.query(
            "select exists (select 1 from team_members where user_id = $1 and status = 'approved' and role = 'admin' and coalesce(is_active, true)) as admin",
            [userId]
        );
        const { rows: players } = await pool.query(
            `select p.player_id, p.full_name, p.team_id from players p
             join team_members tm on tm.team_id = p.team_id and tm.user_id = p.user_id and tm.status = 'approved'
             where p.user_id = $1 order by p.full_name`,
            [userId]
        );
        const { rows: u } = await pool.query('select email from app_users where id = $1', [userId]);
        const types = TYPES.filter(t => !t.adminOnly || adm[0].admin).map(t => {
            const s = byType.get(t.type);
            return {
                type: t.type,
                label: t.label,
                description: t.description,
                in_app: t.inApp === null ? null : s ? s.in_app : t.inApp,
                email: t.email === null ? null : s ? s.email : t.email,
            };
        });
        return { data: { types, email_enabled: mailEnabled(), email: u[0]?.email ?? null, players } };
    });

    app.patch('/api/notifications/prefs', async request => {
        const userId = await requireUser(request);
        const body = (request.body ?? {}) as { type?: unknown; in_app?: unknown; email?: unknown };
        if (!isType(body.type)) throw new ApiError(400, 'Unknown notification type');
        const info = TYPE_MAP.get(body.type)!;
        const { rows: cur } = await pool.query('select in_app, email from notification_prefs where user_id = $1 and type = $2', [userId, body.type]);
        let inApp = cur[0] ? cur[0].in_app : !!info.inApp;
        let email = cur[0] ? cur[0].email : !!info.email;
        if (body.in_app !== undefined) {
            if (typeof body.in_app !== 'boolean' || info.inApp === null) throw new ApiError(400, 'in_app cannot be set for this type');
            inApp = body.in_app;
        }
        if (body.email !== undefined) {
            if (typeof body.email !== 'boolean' || info.email === null) throw new ApiError(400, 'email cannot be set for this type');
            email = body.email;
        }
        await pool.query(
            `insert into notification_prefs (user_id, type, in_app, email) values ($1, $2, $3, $4)
             on conflict (user_id, type) do update set in_app = excluded.in_app, email = excluded.email, updated_at = now()`,
            [userId, body.type, inApp, email]
        );
        return { data: { type: body.type, in_app: info.inApp === null ? null : inApp, email: info.email === null ? null : email } };
    });

    // Unsubscribe from an email link. GET only shows a button (mail scanners open
    // links); POST does it. Mail apps' one-click unsubscribe POSTs here too.
    const unsub = (q: Record<string, unknown>) => {
        const u = String(q.u ?? '');
        const t = String(q.t ?? '');
        const s = String(q.s ?? '');
        if (!UUID.test(u) || !(t === 'all' || isType(t)) || !checkSig(u, t, s)) return null;
        return { userId: u, type: t as NotificationType | 'all' };
    };
    app.get('/api/notifications/unsubscribe', async (request, reply) => {
        const q = request.query as Record<string, unknown>;
        const ok = unsub(q);
        reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
        if (!ok) return reply.status(400).send(page('Link not valid', '<p>This unsubscribe link is not valid.</p>'));
        const what = ok.type === 'all' ? 'all TennisTrack emails' : `“${TYPE_MAP.get(ok.type)!.label}” emails`;
        const action = `/api/notifications/unsubscribe?u=${ok.userId}&t=${ok.type}&s=${encodeURIComponent(String(q.s))}`;
        return reply.send(page('Unsubscribe', `<p style="margin:0 0 16px">Stop receiving ${what}?</p>
<form method="post" action="${action}"><button type="submit" style="background:#132d24;color:#fff;border:0;border-radius:10px;padding:12px 18px;font-weight:600;font-size:15px;cursor:pointer">Unsubscribe</button></form>
<p style="font-size:13px;color:#6b7280;margin-top:16px">You can change this any time under Notification settings in the app.</p>`));
    });
    app.post('/api/notifications/unsubscribe', async (request, reply) => {
        const ok = unsub(request.query as Record<string, unknown>);
        reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-store');
        if (!ok) return reply.status(400).send(page('Link not valid', '<p>This unsubscribe link is not valid.</p>'));
        await setEmailOff(ok.userId, ok.type);
        const settings = appUrl() ? `<a href="${appUrl()}/dashboard/settings/notifications" style="color:#132d24">Notification settings</a>` : 'Notification settings';
        return reply.send(page('Unsubscribed', `<p style="margin:0 0 12px"><strong>Done.</strong> You will not get these emails any more.</p>
<p style="font-size:13px;color:#6b7280">Changed your mind? Turn them back on in ${settings}.</p>`));
    });
}
