/**
 * Keeps what this person last saw on this device, so the app is not empty when it
 * is opened without a connection:
 *  - who is signed in, with their team (localStorage)
 *  - the main lists and live matches (Cache Storage)
 *
 * Saved data is only shown while the server cannot be reached; with a connection
 * the app loads everything from the server as usual. Signing out deletes it.
 */
import { dehydrate, hydrate, type DehydratedState, type QueryClient } from '@tanstack/react-query';
import type { AppUser } from './db';
import { isReachable, subscribeConnection } from './connection';
import type { Tables } from '../types/db';
import type { TeamMemberWithTeam } from '../services/teamService';

export interface SavedSession {
    user: AppUser;
    profile: Tables<'profiles'> | null;
    teamMembership: TeamMemberWithTeam | null;
}

const SESSION_KEY = 'tt_session';

export function readSession(): SavedSession | null {
    try {
        return JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null');
    } catch {
        return null;
    }
}

export function saveSession(session: SavedSession | null) {
    try {
        if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
        else localStorage.removeItem(SESSION_KEY);
    } catch {
        // storage blocked: no offline use
    }
}

type SavedQuery = DehydratedState['queries'][number];

/** First part of the query keys that are kept */
const KEPT = new Set(['players', 'matches', 'liveMatches', 'liveMatch', 'eloRules', 'ratings', 'dashboardStats', 'myPlayer', 'tournaments', 'sessions']);
const CACHE_NAME = 'tt-data-v1';
const CACHE_URL = '/offline-data';
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_AGE_MS = 14 * DAY_MS;
const SAVE_DELAY_MS = 2_000;
const available = typeof caches !== 'undefined'; // https and localhost only

async function readQueries(userId: string): Promise<SavedQuery[]> {
    const saved = await (await caches.open(CACHE_NAME)).match(CACHE_URL).then(r => r?.json()).catch(() => null);
    if (saved?.userId !== userId) return [];
    const oldest = Date.now() - MAX_AGE_MS;
    return (saved.queries as SavedQuery[]).filter(q => q.state.dataUpdatedAt > oldest);
}

/** Keeps the saved copy up to date and shows it whenever the connection is gone. Returns a stop function. */
export function startOfflineCache(client: QueryClient, userId: string): () => void {
    if (!available) return () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const save = async () => {
        timer = undefined;
        const { queries } = dehydrate(client, {
            shouldDehydrateQuery: q => q.state.status === 'success' && KEPT.has(String(q.queryKey[0])),
            shouldDehydrateMutation: () => false,
        });
        const all = new Map((await readQueries(userId)).map(q => [q.queryHash, q]));
        queries.forEach(q => all.set(q.queryHash, q));
        if (stopped) return;
        await (await caches.open(CACHE_NAME)).put(CACHE_URL, new Response(JSON.stringify({ userId, queries: [...all.values()] })));
    };
    const saveSoon = () => {
        timer ??= setTimeout(() => void save().catch(err => console.warn('Offline copy not saved', err)), SAVE_DELAY_MS);
    };
    const restore = async () => {
        if (isReachable()) return;
        const queries = await readQueries(userId);
        // Newer data that is already on screen is not replaced
        if (!stopped) hydrate(client, { queries, mutations: [] }, { defaultOptions: { queries: { gcTime: DAY_MS } } });
    };

    const unsubscribeCache = client.getQueryCache().subscribe(event => {
        if (event.type === 'updated' && event.action.type === 'success' && KEPT.has(String(event.query.queryKey[0]))) saveSoon();
        else if (event.type === 'removed' && !isReachable()) void restore();
    });
    const unsubscribeConnection = subscribeConnection(() => {
        if (isReachable()) void client.invalidateQueries();
        else void restore();
    });
    void restore();
    return () => {
        stopped = true;
        clearTimeout(timer);
        unsubscribeCache();
        unsubscribeConnection();
    };
}

export async function clearOfflineCache(client: QueryClient) {
    // Public pages (key 'public…') may be open without signing in
    client.removeQueries({ predicate: q => !String(q.queryKey[0]).startsWith('public') });
    if (available) await caches.delete(CACHE_NAME);
}
