/**
 * System admin ("super admin") console: every team in the system with its
 * members, every account, and support actions on accounts (reset a password,
 * lock or unlock). Only for emails listed in SYSTEM_ADMIN_EMAILS.
 *
 * Managing the members of a given team (roles, approvals, removal) goes
 * through the team routes in team.ts, which accept system admins too.
 * Every action here is written to the activity log (system.* actions).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { clearLoginAttempts } from './loginAttempts.js';
import { pool } from './db.js';
import { ApiError } from './query.js';
import { generateTempPassword, hashPassword, requireUser } from './auth.js';
import { logActivity } from './activity.js';
import { isSystemAdmin, isSystemAdminEmail } from './systemAdmin.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireSystemAdmin(request: FastifyRequest): Promise<string> {
    const userId = await requireUser(request);
    if (!(await isSystemAdmin(userId))) throw new ApiError(403, 'System admins only', '42501');
    return userId;
}

/** The account a support action targets. Never yourself, never another system admin. */
async function loadTargetUser(request: FastifyRequest, adminId: string) {
    const id = String((request.params as Record<string, string>).userId ?? '');
    if (!UUID.test(id)) throw new ApiError(400, 'Invalid user id');
    const { rows } = await pool.query('select id, email, locked_at from app_users where id = $1', [id]);
    const user = rows[0];
    if (!user) throw new ApiError(404, 'Account not found', 'not_found');
    if (user.id === adminId) throw new ApiError(400, 'You cannot do this to your own account', 'self_change');
    if (isSystemAdminEmail(user.email)) {
        throw new ApiError(403, 'Other system admins are managed through SYSTEM_ADMIN_EMAILS', 'system_admin');
    }
    return user as { id: string; email: string; locked_at: Date | null };
}

/** The team the account belongs to (approved first, then pending), to file the log entry under. */
async function teamOf(userId: string): Promise<string | null> {
    const { rows } = await pool.query(
        `select team_id from team_members where user_id = $1 and status <> 'rejected'
         order by (status = 'approved') desc, created_at desc limit 1`,
        [userId]
    );
    return rows[0]?.team_id ?? null;
}

const ACCOUNT_SELECT = `
    select u.id, u.email::text as email, coalesce(p.full_name, u.full_name) as full_name, u.created_at,
           u.last_sign_in_at, u.must_change_password, u.locked_at,
           m.id as membership_id, m.team_id, t.name as team_name, m.role, m.status, m.is_active
    from app_users u
    left join profiles p on p.id = u.id
    left join lateral (
        select tm.* from team_members tm where tm.user_id = u.id and tm.status <> 'rejected'
        order by (tm.status = 'approved') desc, tm.created_at desc limit 1
    ) m on true
    left join teams t on t.id = m.team_id`;

function withFlags<T extends { email: string }>(rows: T[]) {
    return rows.map(r => ({ ...r, is_system_admin: isSystemAdminEmail(r.email) }));
}

export async function registerSystemRoutes(app: FastifyInstance) {
    // Drives the "System" menu item; never fails for signed-in users.
    app.get('/api/system/access', async request => {
        const userId = await requireUser(request);
        return { data: { system: await isSystemAdmin(userId) } };
    });

    // Every team, with how many people and how much data it has.
    app.get('/api/system/teams', async request => {
        await requireSystemAdmin(request);
        const { rows } = await pool.query(`
            select t.id, t.name, t.created_at,
                   cu.email::text as created_by_email,
                   (select count(*) from team_members m where m.team_id = t.id and m.status = 'approved' and coalesce(m.is_active, true))::int as members,
                   (select count(*) from team_members m where m.team_id = t.id and m.status = 'approved' and coalesce(m.is_active, true) and m.role = 'admin')::int as admins,
                   (select count(*) from team_members m where m.team_id = t.id and m.status = 'approved' and m.is_active = false)::int as inactive,
                   (select count(*) from team_members m where m.team_id = t.id and m.status = 'pending')::int as pending,
                   (select count(*) from players x where x.team_id = t.id)::int as players,
                   (select count(*) from matches x where x.team_id = t.id)::int as matches,
                   (select count(*) from tournaments x where x.team_id = t.id)::int as tournaments,
                   (select max(a.occurred_at) from activity_log a where a.team_id = t.id and a.user_id is not null) as last_activity_at
            from teams t
            left join app_users cu on cu.id = t.created_by
            order by t.name, t.created_at`);
        return { data: rows };
    });

    // Accounts, searchable by email or name; filter: all | no_team | pending | locked | temp_password.
    app.get('/api/system/users', async request => {
        await requireSystemAdmin(request);
        const qs = (request.query ?? {}) as Record<string, unknown>;
        const params: unknown[] = [];
        const where: string[] = [];
        const q = typeof qs.q === 'string' ? qs.q.trim().slice(0, 100) : '';
        if (q) {
            params.push(`%${q.replace(/[\\%_]/g, c => '\\' + c)}%`);
            where.push(`(u.email::text ilike $${params.length} or coalesce(p.full_name, u.full_name, '') ilike $${params.length})`);
        }
        const team = typeof qs.team === 'string' ? qs.team : '';
        if (team && UUID.test(team)) {
            params.push(team);
            where.push(`m.team_id = $${params.length}::uuid`);
        }
        switch (qs.filter) {
            case 'no_team': where.push('m.id is null'); break;
            case 'pending': where.push(`m.status = 'pending'`); break;
            case 'locked': where.push('u.locked_at is not null'); break;
            case 'temp_password': where.push('u.must_change_password'); break;
        }
        const limit = Math.min(Math.max(Number(qs.limit) || 100, 1), 500);
        const cond = where.length ? `where ${where.join(' and ')}` : '';
        const [{ rows }, { rows: count }] = await Promise.all([
            pool.query(`${ACCOUNT_SELECT} ${cond} order by u.last_sign_in_at desc nulls last, u.created_at desc limit ${limit}`, params),
            pool.query(
                `select count(*)::int as n from app_users u left join profiles p on p.id = u.id
                 left join lateral (select tm.* from team_members tm where tm.user_id = u.id and tm.status <> 'rejected'
                                    order by (tm.status = 'approved') desc, tm.created_at desc limit 1) m on true ${cond}`,
                params
            ),
        ]);
        return { data: { users: withFlags(rows), total: count[0].n } };
    });

    // New temporary password for any account (also accounts without a team, or
    // waiting for approval, which no team admin can help). Signs it out everywhere.
    app.post('/api/system/users/:userId/reset-password', async (request, reply) => {
        const adminId = await requireSystemAdmin(request);
        const user = await loadTargetUser(request, adminId);
        const tempPassword = generateTempPassword();
        const { rows: reset } = await pool.query(
            `update app_users set password_hash = $2, must_change_password = true, session_version = session_version + 1
             where id = $1 returning email`,
            [user.id, await hashPassword(tempPassword)]
        );
        if (reset[0]) clearLoginAttempts(reset[0].email.toLowerCase());
        void logActivity(request, {
            userId: adminId,
            action: 'system.password_reset',
            entity: 'app_users',
            entityId: user.id,
            teamId: await teamOf(user.id),
            details: { target_user_id: user.id, as_system_admin: true },
        });
        reply.header('Cache-Control', 'no-store');
        return { data: { temp_password: tempPassword } };
    });

    // Lock (cannot sign in, signed out everywhere) or unlock an account.
    app.post('/api/system/users/:userId/lock', async request => {
        const adminId = await requireSystemAdmin(request);
        const user = await loadTargetUser(request, adminId);
        const body = (request.body ?? {}) as Record<string, unknown>;
        if (typeof body.locked !== 'boolean') throw new ApiError(400, 'locked must be true or false');
        const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) || null : null;
        if (body.locked) {
            await pool.query(
                'update app_users set locked_at = coalesce(locked_at, now()), session_version = session_version + 1 where id = $1',
                [user.id]
            );
        } else {
            await pool.query('update app_users set locked_at = null where id = $1', [user.id]);
        }
        void logActivity(request, {
            userId: adminId,
            action: body.locked ? 'system.account_lock' : 'system.account_unlock',
            entity: 'app_users',
            entityId: user.id,
            teamId: await teamOf(user.id),
            details: { target_user_id: user.id, as_system_admin: true, ...(reason ? { reason } : {}) },
        });
        const { rows } = await pool.query(`${ACCOUNT_SELECT} where u.id = $1`, [user.id]);
        return { data: withFlags(rows)[0] };
    });
}
