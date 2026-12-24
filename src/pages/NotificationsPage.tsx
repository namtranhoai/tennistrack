import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Bell, CheckCheck, Settings } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useMarkRead } from '@/hooks/useNotifications';
import { getNotifications, type AppNotification } from '@/services/notificationService';
import { NotificationList } from '@/components/notifications/NotificationList';

const PAGE = 30;

export default function NotificationsPage() {
    const { user } = useAuth();
    const markRead = useMarkRead();
    const [filter, setFilter] = useState<'all' | 'unread'>('all');
    const q = useInfiniteQuery({
        queryKey: ['notifications', 'page', user?.id],
        queryFn: ({ pageParam }) => getNotifications(PAGE, pageParam),
        initialPageParam: undefined as number | undefined,
        getNextPageParam: last => (last.items.length < PAGE ? undefined : last.items[last.items.length - 1].id),
        enabled: !!user,
    });
    const all: AppNotification[] = q.data?.pages.flatMap(p => p.items) ?? [];
    const unread = q.data?.pages[0]?.unread ?? 0;
    const items = filter === 'unread' ? all.filter(n => !n.read_at) : all;

    return (
        <div className="mx-auto max-w-2xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-2xl font-bold text-gray-900">{tr('Notifications')}</h1>
                    <p className="text-sm text-gray-500">{unread ? tr('{unread} unread', { unread }) : tr('All caught up')}</p>
                </div>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        disabled={!unread || markRead.isPending}
                        onClick={() => markRead.mutate('all')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                    >
                        <CheckCheck className="h-4 w-4" /> {tr('Mark all read')}
                    </button>
                    <Link
                        to="/dashboard/settings/notifications"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#132d24] px-3 py-2 text-sm font-medium text-white hover:bg-[#1d4134]"
                    >
                        <Settings className="h-4 w-4" /> {tr('Settings')}
                    </Link>
                </div>
            </div>

            <div className="inline-flex rounded-lg bg-gray-100 p-1 text-sm">
                {(['all', 'unread'] as const).map(f => (
                    <button
                        key={f}
                        type="button"
                        onClick={() => setFilter(f)}
                        aria-pressed={filter === f}
                        className={`rounded-md px-3 py-1.5 font-medium ${filter === f ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500'}`}
                    >
                        {f === 'all' ? tr('All') : tr('Unread')}
                    </button>
                ))}
            </div>

            <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
                {q.isLoading ? (
                    <p className="px-4 py-10 text-center text-sm text-gray-500">{tr('Loading…')}</p>
                ) : items.length === 0 ? (
                    <div className="px-6 py-14 text-center">
                        <Bell className="mx-auto h-10 w-10 text-gray-300" />
                        <p className="mt-3 font-medium text-gray-700">{filter === 'unread' ? tr('No unread notifications') : tr('No notifications yet')}</p>
                        <p className="mt-1 text-sm text-gray-500">
                            {tr('Your match results, ranking changes and tournament reminders will show up here.')}
                        </p>
                    </div>
                ) : (
                    <NotificationList items={items} onOpen={n => !n.read_at && markRead.mutate([n.id])} />
                )}
            </div>

            {q.hasNextPage && (
                <div className="text-center">
                    <button
                        type="button"
                        onClick={() => q.fetchNextPage()}
                        disabled={q.isFetchingNextPage}
                        className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                    >
                        {q.isFetchingNextPage ? tr('Loading…') : tr('Load older')}
                    </button>
                </div>
            )}
        </div>
    );
}
