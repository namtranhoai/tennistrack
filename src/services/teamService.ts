import { tr } from '../lib/i18n';
import { api, db, NOT_SINGLE_ROW } from '../lib/db';
import type { Tables, TablesInsert } from '../types/db';

type Team = Tables<'teams'>;
type TeamInsert = TablesInsert<'teams'>;
type TeamMember = Tables<'team_members'>;
type TeamMemberInsert = TablesInsert<'team_members'>;

/**
 * Create a new team and set the creator as admin
 */
export async function createTeamAndSetAdmin(teamName: string, userId: string): Promise<{ team: Team; membership: TeamMember }> {
    // Check if user already has a team membership
    const existingMembership = await getUserTeamMembership(userId);
    if (existingMembership) {
        throw new Error(tr('You already have a team membership. Each user can only belong to one team.'));
    }

    // Also check for pending memberships
    const pendingMembership = await getUserPendingMembership(userId);
    if (pendingMembership) {
        throw new Error(tr('You already have a pending team membership request. Please wait for approval or cancel it first.'));
    }

    // Start a transaction by creating the team first
    const teamData: TeamInsert = {
        name: teamName,
        created_by: userId,
    };

    const { data: team, error: teamError } = await db
        .from('teams')
        .insert(teamData)
        .select()
        .single();

    if (teamError) {
        throw teamError;
    }

    // Then create the membership
    const membershipData: TeamMemberInsert = {
        team_id: team.id,
        user_id: userId,
        role: 'admin',
        status: 'approved',
    };

    const { data: membership, error: membershipError } = await db
        .from('team_members')
        .insert(membershipData)
        .select()
        .single();

    if (membershipError) {
        // If membership creation fails, we should ideally rollback the team creation
        // For now, throw the error
        throw membershipError;
    }

    return { team, membership };
}

/**
 * Request to join an existing team
 */
export async function requestJoinTeam(teamId: string, userId: string): Promise<TeamMember> {
    // Check if user already has an approved team membership
    const existingMembership = await getUserTeamMembership(userId);
    if (existingMembership) {
        throw new Error(tr('You already have a team membership. Each user can only belong to one team.'));
    }

    // Check if user already has a pending request
    const pendingMembership = await getUserPendingMembership(userId);
    if (pendingMembership) {
        throw new Error(tr('You already have a pending team membership request. Please wait for approval or cancel it first.'));
    }

    const membershipData: TeamMemberInsert = {
        team_id: teamId,
        user_id: userId,
        role: 'member',
        status: 'pending',
    };

    const { data, error } = await db
        .from('team_members')
        .insert(membershipData)
        .select()
        .single();

    if (error) {
        // Check if it's a unique constraint violation
        if (error.code === '23505') {
            throw new Error(tr('You already have a pending or approved membership request.'));
        }
        throw error;
    }

    return data;
}

/**
 * Get all teams (for the join team list)
 */
export async function getTeams(): Promise<Team[]> {
    const { data, error } = await db
        .from('teams')
        .select('*')
        .order('created_at', { ascending: false });

    if (error) {
        throw error;
    }

    return data || [];
}

export interface TeamMemberWithTeam extends TeamMember {
    teams: {
        name: string;
    } | null;
}

/**
 * Get a user's approved team membership
 */
export async function getUserTeamMembership(userId: string): Promise<TeamMemberWithTeam | null> {
    const { data, error } = await db
        .from('team_members')
        .select(`
            *,
            teams (
                name
            )
        `)
        .eq('user_id', userId)
        .eq('status', 'approved')
        .single();

    if (error) {
        if (error.code === NOT_SINGLE_ROW) {
            // No membership found
            return null;
        }
        console.error('[teamService] Error getting team membership:', error);
        throw error;
    }

    return data;
}

/**
 * Get a user's pending team membership
 */
export async function getUserPendingMembership(userId: string): Promise<TeamMember | null> {
    const { data, error } = await db
        .from('team_members')
        .select('*')
        .eq('user_id', userId)
        .eq('status', 'pending')
        .single();

    if (error) {
        if (error.code === NOT_SINGLE_ROW) {
            // No pending membership found
            return null;
        }
        console.error('[teamService] Error getting pending membership:', error);
        throw error;
    }

    return data;
}

/**
 * Get team details by ID
 */
export async function getTeamById(teamId: string): Promise<Team | null> {
    const { data, error } = await db
        .from('teams')
        .select('*')
        .eq('id', teamId)
        .single();

    if (error) {
        if (error.code === NOT_SINGLE_ROW) {
            return null;
        }
        throw error;
    }

    return data;
}

/**
 * Cancel a pending membership request
 */
export async function cancelMembershipRequest(membershipId: string): Promise<void> {
    const { error } = await db
        .from('team_members')
        .delete()
        .eq('id', membershipId)
        .eq('status', 'pending'); // Only delete if pending

    if (error) {
        throw error;
    }
}

// ---------------------------------------------------------------------
// Member management for team admins (server/src/team.ts)
// ---------------------------------------------------------------------

export type TeamRole = 'admin' | 'member' | 'viewer';

export const ROLE_LABELS: Record<TeamRole, string> = {
    admin: tr('Admin'),
    member: tr('Member'),
    viewer: tr('Viewer'),
};

export const ROLE_DESCRIPTIONS: Record<TeamRole, string> = {
    admin: tr('Manages members, roles and passwords; adds and edits all data'),
    member: tr('Adds players, matches and tournaments; edits only the matches they entered'),
    viewer: tr('Can only view the team\'s data'),
};

export interface ManagedMember {
    id: string;
    team_id: string;
    user_id: string;
    role: TeamRole;
    status: 'pending' | 'approved';
    is_active: boolean;
    created_at: string;
    email: string;
    full_name: string | null;
    last_sign_in_at: string | null;
    must_change_password: boolean;
    /** Locked by a system admin: cannot sign in. */
    locked?: boolean;
    /** Existing account added directly by a team admin, not signed in since: its password can't be reset by team admins yet. */
    awaiting_sign_in?: boolean;
}

export interface AddMemberResult {
    member: ManagedMember;
    /** Shown once: only set when a new account was created. */
    temp_password: string | null;
    created_account: boolean;
}

const base = (teamId: string) => `/api/teams/${encodeURIComponent(teamId)}/members`;

async function unwrap<T>(p: Promise<{ data: T; error: Error | null }>): Promise<T> {
    const { data, error } = await p;
    if (error) throw error;
    return data;
}

/** Approved members and pending requests, with emails (admins only). */
export function listMembers(teamId: string): Promise<ManagedMember[]> {
    return unwrap(api.get<ManagedMember[]>(base(teamId))).then(rows => rows ?? []);
}

/**
 * Add someone by email. A new email gets an account with a temporary password;
 * an existing account must have requested to join this team first.
 */
export function addMember(
    teamId: string,
    input: { email: string; full_name?: string; role: TeamRole; /** System admins: move them out of their current team. */ move?: boolean }
): Promise<AddMemberResult> {
    return unwrap(api.post<AddMemberResult>(base(teamId), input));
}

export function updateMember(
    teamId: string,
    membershipId: string,
    changes: { role?: TeamRole; is_active?: boolean; status?: 'approved' | 'rejected' }
): Promise<ManagedMember> {
    return unwrap(api.patch<ManagedMember>(`${base(teamId)}/${membershipId}`, changes));
}

export const approveMember = (teamId: string, membershipId: string, role: TeamRole = 'member') =>
    updateMember(teamId, membershipId, { status: 'approved', role });
export const rejectMember = (teamId: string, membershipId: string) => updateMember(teamId, membershipId, { status: 'rejected' });
export const setMemberActive = (teamId: string, membershipId: string, isActive: boolean) =>
    updateMember(teamId, membershipId, { is_active: isActive });
export const setMemberRole = (teamId: string, membershipId: string, role: TeamRole) => updateMember(teamId, membershipId, { role });

/** Removes the membership; the account itself stays. */
export async function removeMember(teamId: string, membershipId: string): Promise<void> {
    await unwrap(api.delete(`${base(teamId)}/${membershipId}`));
}

/** Gives the member a new temporary password (returned once) and signs them out everywhere. */
export async function resetMemberPassword(teamId: string, membershipId: string): Promise<string> {
    const data = await unwrap(api.post<{ temp_password: string }>(`${base(teamId)}/${membershipId}/reset-password`));
    return data.temp_password;
}

export interface DeletedItem {
    id: number;
    kind: 'match' | 'player';
    label: string;
    deleted_at: string;
    deleted_by_name: string | null;
}

/** Matches and players deleted in the last 90 days (team admins only). */
export async function listDeleted(teamId: string): Promise<DeletedItem[]> {
    const { data, error } = await api.get<DeletedItem[]>(`/api/teams/${teamId}/deleted`);
    if (error) throw error;
    return data;
}

export async function restoreDeleted(teamId: string, id: number): Promise<void> {
    const { error } = await api.post(`/api/teams/${teamId}/deleted/${id}/restore`);
    if (error) throw error;
}
