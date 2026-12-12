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
