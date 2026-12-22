import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import bcrypt from 'bcryptjs';
import { randomInt } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { pool } from './db.js';
import { ApiError } from './query.js';
import { logActivity } from './activity.js';
import { clearLoginAttempts, takeLoginAttempt } from './loginAttempts.js';

const COOKIE = 'tt_session';
const MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

const secretText = process.env.JWT_SECRET;
if (!secretText || secretText.length < 32) {
    throw new Error('JWT_SECRET must be set to a random string of at least 32 characters');
}
const secret = new TextEncoder().encode(secretText);

export const MIN_PASSWORD_LENGTH = 6;

export interface PublicUser {
    id: string;
    email: string;
    user_metadata: { full_name: string | null };
    created_at: string;
    must_change_password: boolean;
}

interface UserRow {
    id: string;
    email: string;
    full_name: string | null;
    created_at: Date | string;
    must_change_password?: boolean;
}

export const USER_COLS = 'id, email, full_name, created_at, must_change_password, session_version, locked_at';

export function toPublicUser(row: UserRow): PublicUser {
    return {
        id: row.id,
        email: row.email,
        user_metadata: { full_name: row.full_name },
        created_at: new Date(row.created_at).toISOString(),
        must_change_password: !!row.must_change_password,
    };
}

export function checkNewPassword(value: unknown): string {
    const password = String(value ?? '');
    if (password.length < MIN_PASSWORD_LENGTH) {
        throw new ApiError(400, `Password should be at least ${MIN_PASSWORD_LENGTH} characters`, 'weak_password');
    }
    if (password.length > 72) throw new ApiError(400, 'Password must be 72 characters or fewer', 'weak_password');
    return password;
}

export function hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, 10);
}

/** A temporary password that is easy to read out: no 0/O, 1/l/I. */
export function generateTempPassword(length = 10): string {
    const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < length; i++) out += chars[randomInt(chars.length)];
    return out;
}

export async function issueSession(reply: FastifyReply, userId: string, sessionVersion: number) {
    const token = await new SignJWT({ sv: sessionVersion })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(userId)
        .setIssuedAt()
        .setExpirationTime(`${MAX_AGE_SECONDS}s`)
        .sign(secret);
    reply.setCookie(COOKIE, token, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.COOKIE_SECURE !== 'false',
        maxAge: MAX_AGE_SECONDS,
    });
}

/**
 * Returns the signed-in user's id, or null. A session stops working once the
 * account's password changes (session_version is bumped), the account is
 * locked by a system admin, or the account is gone.
 */
export async function sessionUserId(request: FastifyRequest): Promise<string | null> {
    const token = request.cookies[COOKIE];
    if (!token) return null;
    let sub: string;
    let sv: number;
    try {
        const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] });
        if (typeof payload.sub !== 'string') return null;
        sub = payload.sub;
        sv = typeof payload.sv === 'number' ? payload.sv : 0;
    } catch {
        return null;
    }
    const { rows } = await pool.query('select session_version, locked_at from app_users where id = $1', [sub]);
    if (!rows[0] || rows[0].session_version !== sv || rows[0].locked_at) return null;
    return sub;
}

export async function requireUser(request: FastifyRequest): Promise<string> {
    const id = await sessionUserId(request);
    if (!id) throw new ApiError(401, 'Not signed in', 'not_authenticated');
    return id;
}

export function cleanEmail(value: unknown): string {
    const email = String(value ?? '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
        throw new ApiError(400, 'Please enter a valid email address', 'invalid_email');
    }
    return email;
}

export async function registerAuthRoutes(app: FastifyInstance) {
    const limited = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

    app.post('/api/auth/signup', limited, async (request, reply) => {
        const body = (request.body ?? {}) as Record<string, unknown>;
        const email = cleanEmail(body.email);
        const password = checkNewPassword(body.password);
        const fullName = String(body.full_name ?? '').trim() || null;

        const hash = await hashPassword(password);
        const client = await pool.connect();
        try {
            await client.query('begin');
            const existing = await client.query('select 1 from app_users where email = $1', [email]);
            if (existing.rowCount) throw new ApiError(400, 'User already registered', 'user_already_exists');
            const { rows } = await client.query(
                `insert into app_users (email, password_hash, full_name, last_sign_in_at)
                 values ($1, $2, $3, now()) returning ${USER_COLS}`,
                [email, hash, fullName]
            );
            await client.query('insert into profiles (id, full_name) values ($1, $2) on conflict (id) do nothing', [
                rows[0].id,
                fullName ?? email,
            ]);
            await client.query('commit');
            await issueSession(reply, rows[0].id, rows[0].session_version);
            void logActivity(request, { action: 'auth.signup', userId: rows[0].id });
            return { user: toPublicUser(rows[0]) };
        } catch (err) {
            await client.query('rollback');
            throw err;
        } finally {
            client.release();
        }
    });

    app.post('/api/auth/login', limited, async (request, reply) => {
        const body = (request.body ?? {}) as Record<string, unknown>;
        const email = String(body.email ?? '').trim().toLowerCase();
        const password = String(body.password ?? '');
        if (email.length > 254) throw new ApiError(400, 'Invalid login credentials', 'invalid_credentials');
        if (!takeLoginAttempt(email)) {
            throw new ApiError(429, 'Too many sign-in attempts for this account. Wait 15 minutes, or reset your password.', 'too_many_attempts');
        }
        const { rows } = await pool.query(
            `select ${USER_COLS}, password_hash from app_users where email = $1`,
            [email]
        );
        const row = rows[0];
        // Accept both bcrypt prefixes ($2a$/$2b$): accounts imported from the old system use $2a$.
        const ok = row && row.password_hash ? await bcrypt.compare(password, row.password_hash) : false;
        if (ok) clearLoginAttempts(email);
        if (ok && row.locked_at) {
            void logActivity(request, { action: 'auth.login_locked', userId: row.id, actorType: 'guest' });
            throw new ApiError(403, 'This account is locked. Contact the administrator.', 'account_locked');
        }
        if (!ok) {
            // Only failures against a real account are kept (to spot password guessing on it).
            if (row) void logActivity(request, { action: 'auth.login_failed', userId: row.id, actorType: 'guest' });
            throw new ApiError(400, 'Invalid login credentials', 'invalid_credentials');
        }
        await pool.query('update app_users set last_sign_in_at = now() where id = $1', [row.id]);
        await issueSession(reply, row.id, row.session_version);
        void logActivity(request, { action: 'auth.login', userId: row.id });
        return { user: toPublicUser(row) };
    });

    // Signed-in user changes their own password (also how a temporary password is replaced).
    app.post('/api/auth/change-password', limited, async (request, reply) => {
        const userId = await requireUser(request);
        const body = (request.body ?? {}) as Record<string, unknown>;
        const current = String(body.current_password ?? '');
        const next = checkNewPassword(body.new_password);
        const { rows } = await pool.query('select password_hash from app_users where id = $1', [userId]);
        const ok = rows[0] ? await bcrypt.compare(current, rows[0].password_hash) : false;
        if (!ok) throw new ApiError(400, 'Current password is incorrect', 'invalid_credentials');
        if (current === next) throw new ApiError(400, 'New password must be different from the current one', 'same_password');
        const { rows: updated } = await pool.query(
            `update app_users set password_hash = $2, must_change_password = false, session_version = session_version + 1
             where id = $1 returning ${USER_COLS}`,
            [userId, await hashPassword(next)]
        );
        // Other devices are signed out; this one gets a fresh session.
        await issueSession(reply, userId, updated[0].session_version);
        void logActivity(request, { action: 'auth.change_password', userId });
        return { user: toPublicUser(updated[0]) };
    });

    app.post('/api/auth/logout', async (request, reply) => {
        const userId = await sessionUserId(request);
        if (userId) await logActivity(request, { action: 'auth.logout', userId });
        reply.clearCookie(COOKIE, { path: '/' });
        return { ok: true };
    });

    app.get('/api/auth/me', async request => {
        const id = await sessionUserId(request);
        if (!id) return { user: null };
        const { rows } = await pool.query(`select ${USER_COLS} from app_users where id = $1`, [id]);
        return { user: rows[0] ? toPublicUser(rows[0]) : null };
    });
}
