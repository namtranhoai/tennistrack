/**
 * Activity log: page-view reporting (everyone) and the admin activity view.
 * The server decides who is a guest, user, member or admin (server/src/activity.ts).
 */
const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '';

export type ActorType = 'guest' | 'user' | 'member' | 'admin';

export interface ActivityEvent {
    id: number;
    occurred_at: string;
    actor_type: ActorType;
    user_id: string | null;
    visitor_id: string | null;
    team_id: string | null;
    team_name: string | null;
    action: string;
    entity: string | null;
    entity_id: string | null;
    path: string | null;
    ip: string | null;
    user_agent: string | null;
    details: {
        count?: number;
        ids?: string[];
        columns?: string[];
        role?: string | { from?: string; to?: string };
        reason?: string;
        target_user_id?: string;
        as_system_admin?: boolean;
        existing_account?: boolean;
        from_team_name?: string;
    } | null;
    user_name: string | null;
    user_email?: string | null;
    /** The person a member or account admin action changed. */
    target_name?: string | null;
    target_email?: string | null;
}

export interface ActivityReport {
    events: ActivityEvent[];
    summary: {
        total: number;
        page_views: number;
        changes: number;
        logins: number;
        failed_logins: number;
        people: number;
        guests: number;
        by_actor: Partial<Record<ActorType, number>>;
    };
    by_day: { day: string; actor_type: ActorType; n: number }[];
    top_pages: { path: string; n: number }[];
    top_people: { user_id: string; user_name: string | null; user_email?: string | null; actor_type: ActorType; n: number; last_seen: string }[];
    access: { system: boolean; teams: { id: string; name: string }[] };
}

export interface ActivityAccess {
    allowed: boolean;
    system: boolean;
    teams: { id: string; name: string }[];
}

export interface ActivityFilters {
    team?: string;
    actor?: string;
    kind?: string;
    user?: string;
    visitor?: string;
    days?: number;
    limit?: number;
    offset?: number;
}

async function getJson<T>(path: string): Promise<T> {
    const res = await fetch(`${API_BASE}${path}`, { credentials: 'include' });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(json?.message || res.statusText);
    return json.data as T;
}

/** Reports a page view. Fire-and-forget: tracking must never break the app. */
export function reportPageView(path: string): void {
    try {
        void fetch(`${API_BASE}/api/activity/view`, {
            method: 'POST',
            credentials: 'include',
            keepalive: true,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path }),
        }).catch(() => undefined);
    } catch {
        /* ignore */
    }
}

export function getActivityAccess(): Promise<ActivityAccess> {
    return getJson<ActivityAccess>('/api/activity/access');
}

export function getActivity(filters: ActivityFilters): Promise<ActivityReport> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
    try {
        qs.set('tz', Intl.DateTimeFormat().resolvedOptions().timeZone);
    } catch {
        /* server falls back to UTC */
    }
    return getJson<ActivityReport>(`/api/activity?${qs}`);
}
