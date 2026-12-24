import { tr } from '@/lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, Settings } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useMarkRead, useNotificationList, useUnreadCount } from '@/hooks/useNotifications';
import { NotificationList } from './NotificationList';

interface Props {
    /** "dark" on the green phone header, "light" in the sidebar */
    variant?: 'dark' | 'light';
    /** Which side the panel opens towards */
    align?: 'left' | 'right';
}

export function NotificationBell({ variant = 'light', align = 'right' }: Props) {
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    const unread = useUnreadCount();
    const list = useNotificationList(8, open);
    const markRead = useMarkRead();
    const count = unread.data ?? 0;

    useEffect(() => {
        if (!open) return;
        const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
        document.addEventListener('mousedown', onDown);
        window.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onDown);
            window.removeEventListener('keydown', onKey);
        };
    }, [open]);

    const items = list.data?.items ?? [];

    return (
        <div ref={ref} className="relative">
            <button
                type="button"
                onClick={() => setOpen(o => !o)}
                aria-label={count ? tr('Notifications, {count} unread', { count }) : tr('Notifications')}
                aria-expanded={open}
                className={cn(
                    'relative grid h-10 w-10 place-items-center rounded-full focus:outline-none focus:ring-2 focus:ring-[#a3cf08]',
                    variant === 'dark' ? 'text-white hover:bg-white/10' : 'text-gray-600 hover:bg-gray-100'
                )}
            >
                <Bell className="h-5 w-5" />
                {count > 0 && (
                    <span className="absolute right-1 top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white">
                        {count > 99 ? '99+' : count}
                    </span>
                )}
            </button>
            {open && (
                <div
                    role="dialog"
                    aria-label={tr('Notifications')}
                    className={cn(
                        'fixed inset-x-2 top-16 z-[60] max-h-[75vh] overflow-hidden rounded-xl border border-gray-200 bg-white text-gray-900 shadow-2xl sm:absolute sm:inset-x-auto sm:top-12 sm:w-96',
                        align === 'right' ? 'sm:right-0' : 'sm:left-0'
                    )}
                >
                    <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
                        <p className="font-semibold">{tr('Notifications')}</p>
                        <div className="flex items-center gap-1">
                            {count > 0 && (
                                <button
                                    type="button"
                                    onClick={() => markRead.mutate('all')}
                                    className="rounded-md px-2 py-1 text-xs font-medium text-[#132d24] hover:bg-gray-100"
                                >
                                    {tr('Mark all read')}
                                </button>
                            )}
                            <Link
                                to="/dashboard/settings/notifications"
                                onClick={() => setOpen(false)}
                                aria-label={tr('Notification settings')}
                                className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100"
                            >
                                <Settings className="h-4 w-4" />
                            </Link>
                        </div>
                    </div>
                    <div className="max-h-[55vh] overflow-y-auto">
                        {list.isLoading ? (
                            <p className="px-4 py-8 text-center text-sm text-gray-500">{tr('Loading…')}</p>
                        ) : items.length === 0 ? (
                            <div className="px-6 py-10 text-center">
                                <Bell className="mx-auto h-8 w-8 text-gray-300" />
                                <p className="mt-2 text-sm font-medium text-gray-700">{tr('You\'re all caught up')}</p>
                                <p className="mt-1 text-xs text-gray-500">{tr('Results, ranking changes and tournament reminders show up here.')}</p>
                            </div>
                        ) : (
                            <NotificationList
                                compact
                                items={items}
                                onOpen={n => {
                                    if (!n.read_at) markRead.mutate([n.id]);
                                    setOpen(false);
                                }}
                            />
                        )}
                    </div>
                    <Link
                        to="/dashboard/notifications"
                        onClick={() => setOpen(false)}
                        className="block border-t border-gray-100 px-4 py-3 text-center text-sm font-medium text-[#132d24] hover:bg-gray-50"
                    >
                        {tr('See all notifications')}
                    </Link>
                </div>
            )}
        </div>
    );
}
