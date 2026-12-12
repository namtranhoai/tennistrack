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
}

export async function sendMail(mail: Mail): Promise<void> {
    if (!mailEnabled()) throw new Error('Email is not configured (RESEND_API_KEY / MAIL_FROM)');
    const res = await fetch(`${API_URL}/emails`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ from: process.env.MAIL_FROM, to: [mail.to], subject: mail.subject, html: mail.html, text: mail.text }),
        signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
        // Resend's error body says what is wrong (bad key, unverified domain...), never contains the mail.
        const detail = await res.text().catch(() => '');
        throw new Error(`Resend responded ${res.status}: ${detail.slice(0, 300)}`);
    }
}
