/** Rows as CSV that Excel opens with accents intact. Cells that look like formulas are kept as text. */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
    const cell = (v: string | number | null | undefined) => {
        let s = v == null ? '' : String(v);
        if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return `\uFEFF${rows.map(r => r.map(cell).join(',')).join('\r\n')}`;
}
