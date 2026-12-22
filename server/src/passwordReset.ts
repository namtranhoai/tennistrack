/**
 * Self-service "forgot password" by email (sent through Resend, see mail.ts).
 *
 *  - The answer to a request never says whether the email has an account, and
 *    the lookup and sending happen after the answer, so timing doesn't tell either.
 *  - A token is 32 random bytes; only its SHA-256 is stored. It works once,
 *    expires after RESET_TOKEN_MINUTES, and asking again replaces older tokens.
 *  - Using it changes the password, ends every other session and signs in.
 *
 * Needs RESEND_API_KEY, MAIL_FROM and APP_URL (the public address the link
 * points to; never taken from the request's Host header).
 */
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { createHash, randomBytes } from 'node:crypto';
import { clearLoginAttempts } from './loginAttempts.js';
import { pool } from './db.js';
import { ApiError } from './query.js';
import { USER_COLS, checkNewPassword, hashPassword, issueSession, toPublicUser } from './auth.js';
import { mailEnabled, sendMail } from './mail.js';
import { logActivity } from './activity.js';

const TOKEN_MINUTES = Number(process.env.RESET_TOKEN_MINUTES || 60);
/** One email per account per this many seconds, whatever the IP. */
const ACCOUNT_COOLDOWN_SECONDS = 120;

const appUrl = () => (process.env.APP_URL || '').replace(/\/$/, '');
export const resetEnabled = () => mailEnabled() && /^https?:\/\//.test(appUrl());

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

function escapeHtml(s: string) {
    return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

async function createAndSend(email: string, log: FastifyBaseLogger) {
    const { rows } = await pool.query('select id, full_name, locked_at from app_users where email = $1', [email]);
    const user = rows[0];
    // Locked accounts (by a system admin) get no link: it could not be used to sign in anyway.
    if (!user || user.locked_at) return;
    await pool.query('delete from password_reset_tokens where expires_at < now() - interval \'1 day\'');
    const { rowCount: recent } = await pool.query(
        `select 1 from password_reset_tokens where user_id = $1 and created_at > now() - make_interval(secs => $2)`,
        [user.id, ACCOUNT_COOLDOWN_SECONDS]
    );
    if (recent) return;

    const token = randomBytes(32).toString('base64url');
    // A new link replaces any earlier unused one.
    await pool.query('delete from password_reset_tokens where user_id = $1 and used_at is null', [user.id]);
    await pool.query(
        `insert into password_reset_tokens (user_id, token_hash, expires_at)
         values ($1, $2, now() + make_interval(mins => $3))`,
        [user.id, sha256(token), TOKEN_MINUTES]
    );
    const link = `${appUrl()}/reset-password?token=${encodeURIComponent(token)}`;
    const hello = user.full_name ? `Hi ${user.full_name},` : 'Hi,';
    await sendMail({
        to: email,
        subject: 'Reset your TennisTrack password',
        text: `${hello}\n\nSomeone (hopefully you) asked to reset the password for this TennisTrack account.\n\nOpen this link to choose a new password. It works once and expires in ${TOKEN_MINUTES} minutes:\n${link}\n\nIf you didn't ask for this, ignore this email; your password stays the same.`,
        html: `<p>${escapeHtml(hello)}</p>
<p>Someone (hopefully you) asked to reset the password for this TennisTrack account.</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 18px;background:#a3cf08;color:#132d24;border-radius:8px;font-weight:600;text-decoration:none">Choose a new password</a></p>
<p style="color:#555">The link works once and expires in ${TOKEN_MINUTES} minutes. If you didn't ask for this, ignore this email; your password stays the same.</p>`,
    });
    log.info({ userId: user.id }, 'password reset email sent');
}

export async function registerPasswordResetRoutes(app: FastifyInstance) {
    const limited = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });

    app.get('/api/auth/config', async () => ({ data: { password_reset_email: resetEnabled() } }));

    app.post('/api/auth/forgot-password', limited(5), async request => {
        if (!resetEnabled()) throw new ApiError(501, 'Password reset by email is not set up. Ask your team admin.', 'reset_disabled');
        const body = (request.body ?? {}) as Record<string, unknown>;
        const email = String(body.email ?? '').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
            throw new ApiError(400, 'Please enter a valid email address', 'invalid_email');
        }
        // Answer first, then work: same answer and timing whether or not the account exists.
        setImmediate(() => {
            createAndSend(email, request.log).catch(err => request.log.error({ err: String(err) }, 'password reset email failed'));
        });
        return { ok: true };
    });

    app.post('/api/auth/reset-password', limited(10), async (request, reply) => {
        const body = (request.body ?? {}) as Record<string, unknown>;
        const token = String(body.token ?? '');
        const password = checkNewPassword(body.new_password);
        const invalid = new ApiError(400, 'This reset link is invalid or has expired. Ask for a new one.', 'invalid_token');
        if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw invalid;

        const client = await pool.connect();
        try {
            await client.query('begin');
            // Marking it used in the same statement makes it single-use even under concurrent requests.
            const { rows } = await client.query(
                `update password_reset_tokens set used_at = now()
                 where token_hash = $1 and used_at is null and expires_at > now()
                 returning user_id`,
                [sha256(token)]
            );
            if (!rows[0]) throw invalid;
            const { rows: users } = await client.query(
                `update app_users set password_hash = $2, must_change_password = false,
                        session_version = session_version + 1, last_sign_in_at = now()
                 where id = $1 and locked_at is null returning ${USER_COLS}`,
                [rows[0].user_id, await hashPassword(password)]
            );
            if (!users[0]) throw new ApiError(403, 'This account is locked. Contact the administrator.', 'account_locked');
            await client.query('delete from password_reset_tokens where user_id = $1 and used_at is null', [rows[0].user_id]);
            await client.query('commit');
            clearLoginAttempts(users[0].email.toLowerCase());
            await issueSession(reply, users[0].id, users[0].session_version);
            void logActivity(request, { action: 'auth.password_reset_email', userId: users[0].id });
            return { user: toPublicUser(users[0]) };
        } catch (err) {
            await client.query('rollback');
            throw err;
        } finally {
            client.release();
        }
    });
}
