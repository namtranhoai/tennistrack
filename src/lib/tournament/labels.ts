/** Labels used by the text export (for chat apps). Pure functions only (no database access). */

export function pairLabel(p: { player1_name: string; player2_name: string | null } | undefined): string {
    if (!p) return '?';
    return p.player2_name ? `${p.player1_name} & ${p.player2_name}` : p.player1_name;
}

export function timeLabel(t: string | null | undefined): string {
    if (!t) return '';
    return t.slice(0, 5).replace(/^0(\d)/, '$1');
}
