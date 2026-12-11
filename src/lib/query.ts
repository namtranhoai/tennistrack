/**
 * Small helpers shared by the data hooks and services.
 */
import { db, type DbResult } from './db';

/** Returns the result's data, or throws its error. */
export function unwrap<T>(result: DbResult<T>): T {
    if (result.error) throw result.error;
    return result.data;
}

/** Throws unless a team id is known (used inside team-scoped queries). */
export function requireTeamId(teamId: string | null): string {
    if (!teamId) throw new Error('No team membership found');
    return teamId;
}

/**
 * Looks up the signed-in user's approved team. Mutations use this rather than
 * the cached team id so they always act on the user's current membership.
 */
export async function fetchCurrentTeamId(): Promise<string> {
    const { data: { user } } = await db.auth.getUser();
    if (!user) throw new Error('User not authenticated');

    const { data: membership } = await db
        .from<{ team_id: string } | null>('team_members')
        .select('team_id')
        .eq('user_id', user.id)
        .eq('status', 'approved')
        .single();

    if (!membership) throw new Error('No approved team membership found');
    return membership.team_id;
}
