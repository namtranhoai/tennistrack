import { dateLocale, tr } from '@/lib/i18n';
import { Link } from 'react-router-dom';
import { Bell, CalendarClock, CalendarDays, ClipboardCheck, ClipboardList, MapPin, Medal, MessageCircleWarning, Swords, Trophy, UserPlus, Users, Wallet } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AppNotification, NotificationType } from '@/services/notificationService';

const ICONS: Partial<Record<NotificationType, typeof Bell>> = {
    match_result: Trophy,
    match_dispute: MessageCircleWarning,
    rank_change: Medal,
    tournament_new: Swords,
    tournament_soon: CalendarClock,
    tournament_entry: ClipboardList,
    tournament_status: ClipboardCheck,
    match_called: MapPin,
    tournament_results: Trophy,
    session_ask: CalendarDays,
    session_soon: CalendarClock,
    session_change: CalendarDays,
    fund_due: Wallet,
    team_joined: Users,
    join_request: UserPlus,
};

export function timeAgo(iso: string, now = Date.now()): string {
    const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
    if (s < 60) return tr('just now');
    const m = Math.round(s / 60);
    if (m < 60) return tr('{m}m ago', { m });
    const h = Math.round(m / 60);
    if (h < 24) return tr('{h}h ago', { h });
    const d = Math.round(h / 24);
    if (d < 7) return tr('{d}d ago', { d });
    return new Date(iso).toLocaleDateString(dateLocale, { day: 'numeric', month: 'short' });
}

function tone(n: AppNotification): string {
    if (n.type === 'match_result') return n.data?.result === 'win' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700';
    if (n.type === 'rank_change') {
        const from = n.data?.from as number | null | undefined;
        const to = n.data?.to as number | undefined;
        return from != null && to != null && to > from ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700';
    }
    if (n.type === 'join_request' || n.type === 'match_dispute') return 'bg-amber-100 text-amber-800';
    return 'bg-[#132d24]/10 text-[#132d24]';
}

interface Props {
    items: AppNotification[];
    onOpen?: (n: AppNotification) => void;
    compact?: boolean;
}

export function NotificationList({ items, onOpen, compact }: Props) {
    return (
        <ul className="divide-y divide-gray-100">
            {items.map(n => {
                const Icon = ICONS[n.type] ?? Bell;
                const unread = !n.read_at;
                const inner = (
                    <div className={cn('flex gap-3 px-4', compact ? 'py-3' : 'py-4', unread && 'bg-[#a3cf08]/10')}>
                        <span className={cn('mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full', tone(n))}>
                            <Icon className="h-4 w-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                            <p className={cn('text-sm text-gray-900', unread ? 'font-semibold' : 'font-medium')}>{n.title}</p>
                            {n.body && <p className={cn('mt-0.5 text-sm text-gray-600', compact && 'line-clamp-2')}>{n.body}</p>}
                            <p className="mt-1 text-xs text-gray-400">{timeAgo(n.created_at)}</p>
                        </div>
                        {unread && <span aria-label={tr('Unread')} className="mt-2 h-2 w-2 shrink-0 rounded-full bg-[#a3cf08]" />}
                    </div>
                );
                return (
                    <li key={n.id}>
                        {n.link ? (
                            <Link to={n.link} onClick={() => onOpen?.(n)} className="block hover:bg-gray-50 focus:bg-gray-50 focus:outline-none">
                                {inner}
                            </Link>
                        ) : (
                            <button type="button" onClick={() => onOpen?.(n)} className="block w-full text-left hover:bg-gray-50">
                                {inner}
                            </button>
                        )}
                    </li>
                );
            })}
        </ul>
    );
}
