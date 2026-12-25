/**
 * Background work for notifications, inside the API process:
 *   every NOTIFY_TICK_MS (default 30 s) it runs due jobs (notifyEvents.ts),
 *   tournament reminders, schedules and sends summaries (digest.ts), sends
 *   pending notification emails, and once a day removes old notifications.
 *
 * A Postgres advisory lock lets only one process do a tick at a time, so a
 * second API container (or a restart overlapping the old one) is harmless.
 * NOTIFY_WORKER=off turns it off.
 */
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { pool } from './db.js';
import { ApiError } from './query.js';
import { requireUser } from './auth.js';
import { mailEnabled, sendMail } from './mail.js';
import { appUrl, prefsFor, TYPES, unsubscribeUrl, type NotificationType } from './notify.js';
import { esc, frame } from './emailLayout.js';
import { runJob, tournamentReminders } from './notifyEvents.js';
import { sessionReminders } from './sessions.js';
import { currentWindow, digestData, renderDigest, scheduleDigests, sendDueDigests, type Period } from './digest.js';

const TICK_MS = Number(process.env.NOTIFY_TICK_MS || 30_000);
const RETENTION_DAYS = Number(process.env.NOTIFICATION_RETENTION_DAYS || 180);
const LOCK_KEY = 7_431_002; // any constant; identifies this worker's advisory lock
const MAX_EMAIL_ATTEMPTS = 4;
/** After a failed send, wait this many seconds times the attempts so far. */
export const RETRY_SECONDS = Number(process.env.NOTIFY_RETRY_SECONDS || 60);

let lastCleanup = 0;

async function runJobs(log: FastifyBaseLogger) {
    const { rows } = await pool.query(
        'select kind, ref, run_after::text as run_after, attempts from notification_jobs where run_after <= now() order by run_after limit 100'
    );
    for (const j of rows) {
        try {
            await runJob(j.kind, j.ref);
            // Only remove it if nobody pushed it later while it ran.
            await pool.query('delete from notification_jobs where kind = $1 and ref = $2 and run_after = $3::timestamptz', [j.kind, j.ref, j.run_after]);
        } catch (err) {
            log.error({ err, job: j }, 'notification job failed');
            if (j.attempts + 1 >= 5) await pool.query('delete from notification_jobs where kind = $1 and ref = $2', [j.kind, j.ref]);
            else
                await pool.query(
                    `update notification_jobs set attempts = attempts + 1, last_error = $3,
                     run_after = now() + make_interval(mins => 2 * (attempts + 1)) where kind = $1 and ref = $2`,
                    [j.kind, j.ref, String((err as Error).message).slice(0, 500)]
                );
        }
    }
}

function notificationEmail(n: { id: number; user_id: string; type: NotificationType; title: string; body: string | null; link: string | null; email: string }) {
    const label = TYPES.find(t => t.type === n.type)?.label ?? 'Notifications';
    const url = `${appUrl()}${n.link || '/dashboard'}`;
    const unsub = unsubscribeUrl(n.user_id, n.type);
    const html = frame({
        preheader: n.body ?? n.title,
        heading: n.title,
        bodyHtml: n.body ? `<p style="margin:0">${esc(n.body)}</p>` : '',
        button: { label: 'Open in TennisTrack', url },
        footerReason: `You get these because “${label}” emails are on for ${n.email}.`,
        unsubscribeUrl: unsub,
        settingsUrl: `${appUrl()}/dashboard/settings/notifications`,
    });
    const text = `${n.title}\n\n${n.body ?? ''}\n\nOpen: ${url}\n\nUnsubscribe from "${label}" emails: ${unsub}`;
    return { subject: n.title, html, text, unsub };
}

async function sendNotificationEmails(log: FastifyBaseLogger, max = 40) {
    if (!mailEnabled()) {
        // Email was turned off after these were queued.
        await pool.query("update notifications set email_status = 'skipped' where email_status = 'pending'");
        return;
    }
    await pool.query(
        `update notifications set email_status = 'pending' where email_status = 'sending'
         and email_tried_at < now() - interval '15 minutes' and email_attempts < ${MAX_EMAIL_ATTEMPTS}`
    );
    const { rows } = await pool.query(
        `select n.id, n.user_id, n.type, n.title, n.body, n.link, n.created_at, u.email, u.locked_at
         from notifications n join app_users u on u.id = n.user_id
         where n.email_status = 'pending'
           and (n.email_tried_at is null or n.email_tried_at < now() - make_interval(secs => $2 * n.email_attempts))
         order by n.created_at, n.id limit $1`,
        [max, RETRY_SECONDS]
    );
    for (const n of rows) {
        // Preferences may have changed since it was queued; old ones are not worth sending.
        const prefs = await prefsFor([n.user_id], n.type);
        const stale = Date.now() - new Date(n.created_at).getTime() > 2 * 86400_000;
        if (!prefs.get(n.user_id)?.email || n.locked_at || stale) {
            await pool.query("update notifications set email_status = 'skipped' where id = $1", [n.id]);
            continue;
        }
        const { rowCount } = await pool.query(
            "update notifications set email_status = 'sending', email_tried_at = now(), email_attempts = email_attempts + 1 where id = $1 and email_status = 'pending'",
            [n.id]
        );
        if (!rowCount) continue;
        try {
            const mail = notificationEmail(n);
            await sendMail({
                to: n.email,
                subject: mail.subject,
                html: mail.html,
                text: mail.text,
                idempotencyKey: `notification-${n.id}`,
                headers: { 'List-Unsubscribe': `<${mail.unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
            });
            await pool.query("update notifications set email_status = 'sent', email_sent_at = now(), email_error = null where id = $1", [n.id]);
        } catch (err) {
            log.error({ err, notification: n.id }, 'notification email failed');
            await pool.query(
                `update notifications set email_status = case when email_attempts >= ${MAX_EMAIL_ATTEMPTS} then 'failed' else 'pending' end,
                 email_error = $2 where id = $1`,
                [n.id, String((err as Error).message).slice(0, 500)]
            );
            break;
        }
    }
}

async function cleanup() {
    if (Date.now() - lastCleanup < 6 * 3600_000) return;
    lastCleanup = Date.now();
    await pool.query('delete from notifications where created_at < now() - make_interval(days => $1)', [RETENTION_DAYS]);
    await pool.query("delete from digest_runs where created_at < now() - interval '400 days'");
}

export async function tick(log: FastifyBaseLogger): Promise<boolean> {
    const client = await pool.connect();
    let locked = false;
    try {
        const { rows } = await client.query('select pg_try_advisory_lock($1) as ok', [LOCK_KEY]);
        locked = rows[0].ok;
        if (!locked) return false;
        const steps: [string, () => Promise<unknown>][] = [
            ['jobs', () => runJobs(log)],
            ['reminders', () => tournamentReminders()],
            ['session reminders', () => sessionReminders()],
            ['schedule summaries', () => scheduleDigests()],
            ['notification emails', () => sendNotificationEmails(log)],
            ['summary emails', () => sendDueDigests(40, log)],
            ['cleanup', () => cleanup()],
        ];
        for (const [name, step] of steps) {
            try {
                await step();
            } catch (err) {
                log.error({ err }, `notification worker: ${name} failed`);
            }
        }
        return true;
    } finally {
        if (locked) await client.query('select pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
        client.release();
    }
}

export function startNotificationWorker(log: FastifyBaseLogger): () => void {
    if (process.env.NOTIFY_WORKER === 'off') return () => {};
    let running = false;
    let stopped = false;
    const run = async () => {
        if (running || stopped) return;
        running = true;
        try {
            await tick(log);
        } catch (err) {
            log.error({ err }, 'notification worker tick failed');
        } finally {
            running = false;
        }
    };
    const timer = setInterval(run, TICK_MS);
    timer.unref();
    setTimeout(run, Math.min(5000, TICK_MS)).unref();
    return () => {
        stopped = true;
        clearInterval(timer);
    };
}

// ---------------------------------------------------------------------
// Summary preview (in the browser) and "send me a test" for the signed-in user
// ---------------------------------------------------------------------
const testSends = new Map<string, number[]>();

function periodParam(v: unknown): Period {
    if (v === 'week' || v === 'month' || v === 'year') return v;
    throw new ApiError(400, 'period must be week, month or year');
}

export async function registerDigestRoutes(app: FastifyInstance) {
    app.get('/api/notifications/digest/preview', async (request, reply) => {
        const userId = await requireUser(request);
        const period = periodParam((request.query as Record<string, unknown>).period ?? 'week');
        const data = await digestData(userId, currentWindow(period));
        if (!data) throw new ApiError(404, 'Join a team to get summaries');
        const mail = renderDigest(data, userId);
        reply.header('Cache-Control', 'no-store').header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src * data:");
        if ((request.query as Record<string, unknown>).format === 'json') return { data: { subject: mail.subject, text: mail.text } };
        return reply.type('text/html; charset=utf-8').send(mail.html);
    });

    app.post('/api/notifications/digest/test', async request => {
        const userId = await requireUser(request);
        const period = periodParam((request.body as Record<string, unknown> | null)?.period ?? 'week');
        if (!mailEnabled()) throw new ApiError(400, 'Email is not set up on this server', 'mail_disabled');
        const now = Date.now();
        const recent = (testSends.get(userId) ?? []).filter(t => now - t < 3600_000);
        if (recent.length >= 5) throw new ApiError(429, 'You can send 5 test emails an hour. Try again later.');
        const data = await digestData(userId, currentWindow(period));
        if (!data) throw new ApiError(404, 'Join a team to get summaries');
        const mail = renderDigest(data, userId);
        recent.push(now);
        testSends.set(userId, recent);
        await sendMail({ to: data.email, subject: `[Preview] ${mail.subject}`, html: mail.html, text: mail.text });
        return { data: { sent_to: data.email } };
    });
}
