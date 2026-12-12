/**
 * System admins ("super admins"): the people who run this installation.
 * They are listed by email in the SYSTEM_ADMIN_EMAILS environment variable
 * (comma separated), so nobody can make themselves one from inside the app.
 */
import { pool } from './db.js';

export function systemAdminEmails(): Set<string> {
    return new Set(
        (process.env.SYSTEM_ADMIN_EMAILS || '')
            .split(',')
            .map(s => s.trim().toLowerCase())
            .filter(Boolean)
    );
}

export function isSystemAdminEmail(email: string | null | undefined): boolean {
    return !!email && systemAdminEmails().has(String(email).toLowerCase());
}

export async function isSystemAdmin(userId: string): Promise<boolean> {
    const emails = systemAdminEmails();
    if (!emails.size) return false;
    const { rows } = await pool.query('select email from app_users where id = $1', [userId]);
    return !!rows[0] && emails.has(String(rows[0].email).toLowerCase());
}
