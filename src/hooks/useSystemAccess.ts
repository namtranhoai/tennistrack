import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { getSystemAccess } from '@/services/systemService';

/** Whether the signed-in user is a system admin (SYSTEM_ADMIN_EMAILS on the server). */
export function useSystemAccess() {
    const { user } = useAuth();
    const q = useQuery({
        queryKey: ['system-access', user?.id],
        queryFn: getSystemAccess,
        enabled: !!user,
        staleTime: 5 * 60 * 1000,
    });
    return { isSystemAdmin: q.data === true, loading: q.isLoading };
}
