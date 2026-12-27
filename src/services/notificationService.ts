/**
 * Notifications (bell), preferences and summary previews.
 * Server side: server/src/notify.ts, notifyWorker.ts and digest.ts.
 */
import { api } from '../lib/db';

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '';

export type NotificationType =
    | 'match_result'
    | 'match_dispute'
    | 'rank_change'
    | 'tournament_new'
    | 'tournament_soon'
    | 'tournament_entry'
    | 'tournament_status'
    | 'match_called'
    | 'tournament_results'
    | 'session_ask'
    | 'session_soon'
    | 'session_change'
    | 'fund_due'
    | 'team_joined'
    | 'join_request'
    | 'digest_weekly'
    | 'digest_monthly'
    | 'digest_yearly';

export interface AppNotification {
    id: number;
    type: NotificationType;
    title: string;
    body: string | null;
    link: string | null;
    data: Record<string, unknown> | null;
    created_at: string;
    read_at: string | null;
}

export interface NotificationPage {
    items: AppNotification[];
    unread: number;
}

export interface NotificationPref {
    type: NotificationType;
    label: string;
    description: string;
    /** null = this channel is not offered for the type */
    in_app: boolean | null;
    email: boolean | null;
}

export interface NotificationPrefs {
    types: NotificationPref[];
    email_enabled: boolean;
    email: string | null;
    players: { player_id: number; full_name: string; team_id: string }[];
}

export type DigestPeriod = 'week' | 'month' | 'year';

function unwrap<T>({ data, error }: { data: T; error: Error | null }): T {
    if (error) throw error;
    return data;
}

export async function getNotifications(limit = 20, before?: number): Promise<NotificationPage> {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (before) qs.set('before', String(before));
    return unwrap(await api.get<NotificationPage>(`/api/notifications?${qs}`));
}

export async function getUnreadCount(): Promise<number> {
    return unwrap(await api.get<{ unread: number }>('/api/notifications/unread-count')).unread;
}

export async function markRead(ids: number[] | 'all'): Promise<number> {
    const body = ids === 'all' ? { all: true } : { ids };
    return unwrap(await api.post<{ unread: number }>('/api/notifications/read', body)).unread;
}

export async function getPrefs(): Promise<NotificationPrefs> {
    return unwrap(await api.get<NotificationPrefs>('/api/notifications/prefs'));
}

export async function setPref(type: NotificationType, change: { in_app?: boolean; email?: boolean }): Promise<NotificationPref> {
    return unwrap(await api.patch<NotificationPref>('/api/notifications/prefs', { type, ...change }));
}

export function digestPreviewUrl(period: DigestPeriod): string {
    return `${API_BASE}/api/notifications/digest/preview?period=${period}`;
}

export async function sendTestDigest(period: DigestPeriod): Promise<string> {
    return unwrap(await api.post<{ sent_to: string }>('/api/notifications/digest/test', { period })).sent_to;
}
