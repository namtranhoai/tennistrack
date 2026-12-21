/**
 * Emails to people who registered for a tournament with an email address.
 * They may have no account, so these are plain service emails (no preferences):
 * only sent when their own entry changes. Never throws.
 */
import { pool } from './db.js';
import { esc } from './emailLayout.js';
import { mailEnabled, sendMail } from './mail.js';
import { appUrl } from './notify.js';
import { shortDate } from './notifyData.js';

export type EntryMailKind = 'received' | 'pending' | 'confirmed' | 'waitlist' | 'withdrawn' | 'declined';

const STATUS_TEXT: Record<Exclude<EntryMailKind, 'received'>, { subject: string; text: string }> = {
    pending: { subject: 'Registration received', text: 'Your registration is with the organiser. You will get another email when it is confirmed.' },
    confirmed: { subject: "You're in", text: 'Your place is confirmed.' },
    waitlist: { subject: "You're on the waiting list", text: 'The event is full, so you are on the waiting list. We will email you if a place opens up.' },
    withdrawn: { subject: 'Entry withdrawn', text: 'Your entry has been withdrawn.' },
    declined: { subject: 'Entry not accepted', text: 'The organiser could not accept this entry. Reply to them directly if you have questions.' },
};

export async function sendEntryEmail(pairId: number, kind: EntryMailKind): Promise<void> {
    try {
        if (!mailEnabled() || !appUrl()) return;
        const { rows } = await pool.query(
            `select k.email, k.manage_token, p.status, p.player1_name, p.player2_name, e.name as event_name, e.format, e.fee, t.name,
                    to_char(t.event_date, 'YYYY-MM-DD') as event_date, t.location, t.registration_info
             from tournament_entry_contacts k join tournament_pairs p on p.id = k.pair_id
             join tournament_events e on e.id = p.event_id join tournaments t on t.id = p.tournament_id
             where k.pair_id = $1 and k.email is not null`,
            [pairId]
        );
        const r = rows[0];
        if (!r) return;
        const s = STATUS_TEXT[(kind === 'received' ? r.status : kind) as keyof typeof STATUS_TEXT];
        const names = [r.player1_name, r.player2_name].filter(Boolean).join(' & ');
        const url = `${appUrl()}/entry/${r.manage_token}`;
        const showFee = ['pending', 'confirmed'].includes(r.status) && (r.fee || r.registration_info);
        const lines = [
            `${names} - ${r.event_name}`,
            [shortDate(r.event_date), r.location].filter(Boolean).join(' · '),
            s.text,
            ...(r.format === 'doubles' && !r.player2_name ? ['You registered without a partner. The organiser will help you find one.'] : []),
            ...(showFee && r.fee ? [`Entry fee: ${r.fee}`] : []),
            ...(showFee && r.registration_info ? [r.registration_info as string] : []),
        ];
        const html = `<!doctype html><html lang="en"><body style="margin:0;background:#f3f4f6;padding:24px 12px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111827">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden">
<div style="background:#132d24;padding:18px 28px;color:#fff;font-weight:800;font-size:18px">${esc(r.name)}</div>
<div style="padding:20px 28px;font-size:15px;line-height:1.55">
<h1 style="margin:0 0 12px;font-size:21px;color:#132d24">${esc(s.subject)}</h1>
${lines.map(l => `<p style="margin:0 0 10px">${esc(l).replace(/\n/g, '<br>')}</p>`).join('\n')}
<p style="margin:18px 0 6px"><a href="${esc(url)}" style="display:inline-block;background:#a3cf08;color:#132d24;text-decoration:none;font-weight:700;border-radius:10px;padding:12px 20px">View or withdraw your entry</a></p>
<p style="margin:14px 0 0;font-size:12px;color:#6b7280">You got this email because this address was used to register. Keep the link private: anyone with it can withdraw the entry.</p>
</div></div></body></html>`;
        await sendMail({
            to: r.email,
            subject: `${s.subject}: ${r.name}`.replace(/[\r\n]+/g, ' ').slice(0, 200),
            html,
            text: `${s.subject}\n\n${lines.join('\n')}\n\nView or withdraw your entry: ${url}\n`,
        });
    } catch (err) {
        console.error('entry email failed', (err as Error).message);
    }
}
