/**
 * System admin ("super admin") console: all teams, all accounts, and support
 * actions on accounts. Only emails in SYSTEM_ADMIN_EMAILS get answers;
 * see server/src/system.ts. Managing a team's members reuses teamService.
 */
import { api } from '../lib/db';
import type { TeamRole } from './teamService';

export interface SystemTeam {
    id: string;
    name: string;
    created_at: string;
    created_by_email: string | null;
    members: number;
    admins: number;
    inactive: number;
    pending: number;
    players: number;
    matches: number;
    tournaments: number;
    last_activity_at: string | null;
}

export interface SystemAccount {
    id: string;
    email: string;
    full_name: string | null;
    created_at: string;
    last_sign_in_at: string | null;
    must_change_password: boolean;
    locked_at: string | null;
    membership_id: string | null;
    team_id: string | null;
    team_name: string | null;
    role: TeamRole | null;
    status: 'pending' | 'approved' | null;
    is_active: boolean | null;
    is_system_admin: boolean;
}

export type AccountFilter = '' | 'no_team' | 'pending' | 'locked' | 'temp_password';

async function unwrap<T>(p: Promise<{ data: T; error: Error | null }>): Promise<T> {
    const { data, error } = await p;
    if (error) throw error;
    return data;
}

export async function getSystemAccess(): Promise<boolean> {
    const data = await unwrap(api.get<{ system: boolean }>('/api/system/access'));
    return !!data?.system;
}

export function listTeams(): Promise<SystemTeam[]> {
    return unwrap(api.get<SystemTeam[]>('/api/system/teams')).then(rows => rows ?? []);
}

export function listAccounts(params: { q?: string; filter?: AccountFilter; team?: string; limit?: number }) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) qs.set(k, String(v));
    return unwrap(api.get<{ users: SystemAccount[]; total: number }>(`/api/system/users?${qs}`));
}

/** New temporary password (returned once); the account is signed out everywhere. */
export async function resetAccountPassword(userId: string): Promise<string> {
    const data = await unwrap(api.post<{ temp_password: string }>(`/api/system/users/${encodeURIComponent(userId)}/reset-password`));
    return data.temp_password;
}

/** Locked accounts cannot sign in and are signed out everywhere. */
export function setAccountLocked(userId: string, locked: boolean, reason?: string): Promise<SystemAccount> {
    return unwrap(api.post<SystemAccount>(`/api/system/users/${encodeURIComponent(userId)}/lock`, { locked, reason }));
}
