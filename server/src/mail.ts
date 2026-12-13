/**
 * Outgoing email through Resend (https://resend.com/docs/api-reference/emails/send-email).
 *   RESEND_API_KEY  API key (sending access is enough)
 *   MAIL_FROM       sender on a domain verified in Resend, e.g. "TennisTrack <no-reply@namtran.ca>"
 *   RESEND_API_URL  optional, only for tests (defaults to https://api.resend.com)
 */
const API_URL = (process.env.RESEND_API_URL || 'https://api.resend.com').replace(/\/$/, '');

export function mailEnabled(): boolean {
    return !!(process.env.RESEND_API_KEY && process.env.MAIL_FROM);
}

export interface Mail {
    to: string;
    subject: string;
    html: string;
    text: string;
    /** Extra headers, e.g. List-Unsubscribe. */
    headers?: Record<string, string>;
    /** Resend keeps this for 24 hours: a retry with the same key is not sent twice. */
    idempotencyKey?: string;
}

/**
 * Resend allows a few requests per second per account. Every email from this
 * process waits its turn here, MAIL_MIN_INTERVAL_MS apart (default 600 ms).
 */
const MIN_INTERVAL_MS = Number(process.env.MAIL_MIN_INTERVAL_MS ?? 600);
let queue: Promise<void> = Promise.resolve();
function nextSlot(): Promise<void> {
    const slot = queue.then(() => new Promise<void>(r => setTimeout(r, MIN_INTERVAL_MS)));
    const mine = queue;
    queue = slot;
    return mine;
}

export async function sendMail(mail: Mail): Promise<void> {
    if (!mailEnabled()) throw new Error('Email is not configured (RESEND_API_KEY / MAIL_FROM)');
    await nextSlot();
    const res = await fetch(`${API_URL}/emails`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
            'Content-Type': 'application/json',
            ...(mail.idempotencyKey ? { 'Idempotency-Key': mail.idempotencyKey } : {}),
        },
        body: JSON.stringify({
            from: process.env.MAIL_FROM,
            to: [mail.to],
            subject: mail.subject,
            html: mail.html,
            text: mail.text,
            ...(mail.headers ? { headers: mail.headers } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
        // Resend's error body says what is wrong (bad key, unverified domain...), never contains the mail.
        const detail = await res.text().catch(() => '');
        throw new Error(`Resend responded ${res.status}: ${detail.slice(0, 300)}`);
    }
}
