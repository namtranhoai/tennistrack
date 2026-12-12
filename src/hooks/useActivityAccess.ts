import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { getActivityAccess } from '@/services/activityService';

/** Whether the signed-in user may open the Activity page (team admins and system admins). */
export function useActivityAccess() {
    const { user } = useAuth();
    return useQuery({
        queryKey: ['activity-access', user?.id],
        queryFn: getActivityAccess,
        enabled: !!user,
        staleTime: 5 * 60 * 1000,
    });
}
