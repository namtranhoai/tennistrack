import { useAuth } from '../contexts/AuthContext';
import type { TeamRole } from '../services/teamService';

/**
 * The signed-in user's role in their team. Viewers can only read: the API
 * refuses their writes, and the UI hides add/edit/delete controls with canEdit.
 */
export function useTeamRole(): { role: TeamRole | null; isAdmin: boolean; canEdit: boolean } {
    const { teamMembership } = useAuth();
    const role = (teamMembership?.status === 'approved' && teamMembership.is_active !== false
        ? teamMembership.role
        : null) as TeamRole | null;
    return { role, isAdmin: role === 'admin', canEdit: role === 'admin' || role === 'member' };
}

/**
 * Which matches the user can change: admins all, members the ones they entered
 * and tournament matches. Same rule as matchEditor in server/src/policies.ts.
 */
export function useCanEditMatch(): (match: { created_by: string | null; tournament_id: number | null }) => boolean {
    const { user } = useAuth();
    const { isAdmin, canEdit } = useTeamRole();
    return match => isAdmin || (canEdit && (match.tournament_id != null || match.created_by === user?.id));
}
