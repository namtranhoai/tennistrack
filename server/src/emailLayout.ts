/**
 * HTML for notification and summary emails. Tables and inline styles only,
 * so it looks the same in Gmail, Outlook and phone mail apps.
 */
export function esc(s: unknown): string {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const GREEN = '#132d24';
const LIME = '#a3cf08';

export interface EmailFrame {
    /** Hidden line shown after the subject in the inbox list. */
    preheader: string;
    heading: string;
    /** Already-escaped HTML for the body. */
    bodyHtml: string;
    button?: { label: string; url: string } | null;
    /** Why they got it, and the unsubscribe link. */
    footerReason: string;
    unsubscribeUrl: string;
    settingsUrl: string;
}

export function frame(f: EmailFrame): string {
    const button = f.button
        ? `<tr><td style="padding:8px 28px 4px"><a href="${esc(f.button.url)}" style="display:inline-block;background:${LIME};color:${GREEN};text-decoration:none;font-weight:700;border-radius:10px;padding:12px 20px;font-size:15px">${esc(f.button.label)}</a></td></tr>`
        : '';
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(f.heading)}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(f.preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f3f4f6"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111827">
<tr><td style="background:${GREEN};padding:18px 28px"><span style="color:#ffffff;font-weight:800;font-size:18px;letter-spacing:.2px">Tennis<span style="color:${LIME}">Track</span></span></td></tr>
<tr><td style="padding:24px 28px 8px"><h1 style="margin:0;font-size:21px;line-height:1.3;color:${GREEN}">${esc(f.heading)}</h1></td></tr>
<tr><td style="padding:4px 28px 12px;font-size:15px;line-height:1.55">${f.bodyHtml}</td></tr>
${button}
<tr><td style="padding:24px 28px 22px;font-size:12px;line-height:1.5;color:#6b7280;border-top:1px solid #f0f0f0">
${esc(f.footerReason)}<br>
<a href="${esc(f.settingsUrl)}" style="color:#6b7280">Notification settings</a> · <a href="${esc(f.unsubscribeUrl)}" style="color:#6b7280">Unsubscribe</a>
</td></tr>
</table></td></tr></table></body></html>`;
}

/** A small key figure box, used in summaries. */
export function statCells(stats: { label: string; value: string; tone?: 'up' | 'down' | null }[]): string {
    const cells = stats
        .map(
            s => `<td width="${Math.floor(100 / stats.length)}%" style="padding:4px"><div style="background:#f6f8f3;border-radius:12px;padding:12px 8px;text-align:center">
<div style="font-size:22px;font-weight:800;color:${s.tone === 'up' ? '#15803d' : s.tone === 'down' ? '#b91c1c' : GREEN}">${esc(s.value)}</div>
<div style="font-size:12px;color:#6b7280;margin-top:2px">${esc(s.label)}</div></div></td>`
        )
        .join('');
    return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:8px 0 4px"><tr>${cells}</tr></table>`;
}

export function sectionTitle(text: string): string {
    return `<h2 style="margin:22px 0 8px;font-size:15px;text-transform:uppercase;letter-spacing:.6px;color:#6b7280">${esc(text)}</h2>`;
}

/** Rows like "W  6-3 6-4  vs Nam / Tuan   12 Dec". Cells are escaped by the caller. */
export function rowsTable(rows: string[][]): string {
    const tr = rows
        .map(cells => `<tr>${cells.map((c, i) => `<td style="padding:7px 6px;border-bottom:1px solid #f0f0f0;font-size:14px;${i === cells.length - 1 ? 'text-align:right;color:#6b7280;white-space:nowrap' : ''}">${c}</td>`).join('')}</tr>`)
        .join('');
    return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">${tr}</table>`;
}

export function badge(result: 'win' | 'loss' | string): string {
    const win = result === 'win';
    return `<span style="display:inline-block;min-width:22px;text-align:center;border-radius:6px;padding:2px 6px;font-weight:700;font-size:12px;background:${win ? '#dcfce7' : '#fee2e2'};color:${win ? '#15803d' : '#b91c1c'}">${win ? 'W' : 'L'}</span>`;
}
