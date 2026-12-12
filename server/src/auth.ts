import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';
import { pool } from './db.js';
import { ApiError } from './query.js';
import { logActivity } from './activity.js';

const COOKIE = 'tt_session';
const MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

const secretText = process.env.JWT_SECRET;
if (!secretText || secretText.length < 32) {
    throw new Error('JWT_SECRET must be set to a random string of at least 32 characters');
}
const secret = new TextEncoder().encode(secretText);

export interface PublicUser {
    id: string;
    email: string;
    user_metadata: { full_name: string | null };
    created_at: string;
}

function toPublicUser(row: { id: string; email: string; full_name: string | null; created_at: Date | string }): PublicUser {
    return {
        id: row.id,
        email: row.email,
        user_metadata: { full_name: row.full_name },
        created_at: new Date(row.created_at).toISOString(),
    };
}

async function issueSession(reply: FastifyReply, userId: string) {
    const token = await new SignJWT({})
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

/** Returns the signed-in user's id, or null. */
export async function sessionUserId(request: FastifyRequest): Promise<string | null> {
    const token = request.cookies[COOKIE];
    if (!token) return null;
    try {
        const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] });
        return typeof payload.sub === 'string' ? payload.sub : null;
    } catch {
        return null;
    }
}

export async function requireUser(request: FastifyRequest): Promise<string> {
    const id = await sessionUserId(request);
    if (!id) throw new ApiError(401, 'Not signed in', 'not_authenticated');
    return id;
}

function cleanEmail(value: unknown): string {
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
        const password = String(body.password ?? '');
        const fullName = String(body.full_name ?? '').trim() || null;
        if (password.length < 6) throw new ApiError(400, 'Password should be at least 6 characters', 'weak_password');

        const hash = await bcrypt.hash(password, 10);
        const client = await pool.connect();
        try {
            await client.query('begin');
            const existing = await client.query('select 1 from app_users where email = $1', [email]);
            if (existing.rowCount) throw new ApiError(400, 'User already registered', 'user_already_exists');
            const { rows } = await client.query(
                `insert into app_users (email, password_hash, full_name, last_sign_in_at)
                 values ($1, $2, $3, now()) returning id, email, full_name, created_at`,
                [email, hash, fullName]
            );
            await client.query('insert into profiles (id, full_name) values ($1, $2) on conflict (id) do nothing', [
                rows[0].id,
                fullName ?? email,
            ]);
            await client.query('commit');
            await issueSession(reply, rows[0].id);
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
        const { rows } = await pool.query(
            'select id, email, full_name, created_at, password_hash from app_users where email = $1',
            [email]
        );
        const row = rows[0];
        // Accept both bcrypt prefixes ($2a$/$2b$): accounts imported from the old system use $2a$.
        const ok = row && row.password_hash ? await bcrypt.compare(password, row.password_hash) : false;
        if (!ok) {
            // Only failures against a real account are kept (to spot password guessing on it).
            if (row) void logActivity(request, { action: 'auth.login_failed', userId: row.id, actorType: 'guest' });
            throw new ApiError(400, 'Invalid login credentials', 'invalid_credentials');
        }
        await pool.query('update app_users set last_sign_in_at = now() where id = $1', [row.id]);
        await issueSession(reply, row.id);
        void logActivity(request, { action: 'auth.login', userId: row.id });
        return { user: toPublicUser(row) };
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
        const { rows } = await pool.query('select id, email, full_name, created_at from app_users where id = $1', [id]);
        return { user: rows[0] ? toPublicUser(rows[0]) : null };
    });
}
