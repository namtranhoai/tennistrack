import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { getNotifications, getUnreadCount, markRead } from '@/services/notificationService';

/** Unread count for the bell: checked every minute and when the tab comes back. */
export function useUnreadCount() {
    const { user } = useAuth();
    return useQuery({
        queryKey: ['notifications', 'unread', user?.id],
        queryFn: getUnreadCount,
        enabled: !!user,
        refetchInterval: 60_000,
        refetchOnWindowFocus: true,
        staleTime: 15_000,
    });
}

export function useNotificationList(limit = 20, enabled = true) {
    const { user } = useAuth();
    return useQuery({
        queryKey: ['notifications', 'list', user?.id, limit],
        queryFn: () => getNotifications(limit),
        enabled: !!user && enabled,
        staleTime: 10_000,
    });
}

export function useMarkRead() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (ids: number[] | 'all') => markRead(ids),
        onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
    });
}
