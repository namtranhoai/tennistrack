/**
 * Changes made on this device that the server does not have yet.
 *
 * Live scores, live stats and quick results are written here first (localStorage,
 * so they survive a closed tab or an empty battery) and then sent in the order
 * they were made. Without a connection they simply wait.
 *
 * A set created offline gets a negative id. Once the server has given it a real
 * one, everything waiting for that set is moved over (resolveSetId).
 */
import { useSyncExternalStore } from 'react';
import { api, db, isConnectionError, type DbError } from './db';
import { isReachable, subscribeConnection } from './connection';
import { unwrap } from './query';
import { upsertSetPlayerStats, type SetPlayerStatsRows } from './spInputHelpers';
import type { Tables, TablesUpdate } from '../types/db';

export type SetRow = Tables<'sets'>;

export type OutboxChange =
    | { kind: 'newSet'; matchId: number; setId: number; row: SetRow }
    | { kind: 'set'; matchId: number; setId: number; values: TablesUpdate<'sets'> }
    | { kind: 'stats'; matchId: number; setId: number; matchPlayerId: number; rows: SetPlayerStatsRows }
    | { kind: 'match'; matchId: number; values: TablesUpdate<'matches'> }
    /** body: what POST /api/matches takes, with match.client_id */
    | { kind: 'newMatch'; clientId: string; body: unknown };

export type OutboxEntry = OutboxChange & {
    key: string;
    userId: string;
    /** Changes with every edit, so an edit made while sending is not lost */
    rev: string;
    /** What it is, for the person: "Nam vs Minh" */
    label: string;
    /** The server refused it. It waits until the person tries again or drops it. */
    error?: string;
};

interface Store {
    entries: OutboxEntry[];
    /** Real ids of sets that were created offline */
    setIds: Record<string, number>;
}

const STORAGE_KEY = 'tt_outbox';
const RETRY_MS = 15_000;
const SEND_TIMEOUT_MS = 20_000;

let store: Store = read() ?? { entries: [], setIds: {} };
let userId: string | null = null;
let sending = false;
let sendAgain = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let timerAt = 0;
const listeners = new Set<() => void>();
const sentListeners = new Set<(change: OutboxEntry) => void>();

/** null: storage is blocked, so memory is all there is. */
function read(): Store | null {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
        return { entries: saved?.entries ?? [], setIds: saved?.setIds ?? {} };
    } catch {
        return null;
    }
}

/** Reads the newest state first: another tab may have changed it. */
function change(fn: (current: Store) => Store) {
    store = fn(read() ?? store);
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch {
        // kept in memory only
    }
    listeners.forEach(l => l());
}

const keyOf = (c: OutboxChange) =>
    c.kind === 'newMatch' ? `newMatch:${c.clientId}`
        : c.kind === 'match' ? `match:${c.matchId}`
            : c.kind === 'stats' ? `stats:${c.setId}:${c.matchPlayerId}`
                : `${c.kind}:${c.setId}`;

export function resolveSetId<T extends number | null>(setId: T): T {
    return ((setId != null && setId < 0 && store.setIds[setId]) || setId) as T;
}

/** Saves a change on this device and sends it after `delayMs`. A newer change to the same thing replaces the older one. */
export function enqueue(input: OutboxChange, label: string, delayMs = 0) {
    if (!userId) throw new Error('Sign in first');
    const owner = userId;
    change(current => {
        const c = 'setId' in input ? { ...input, setId: current.setIds[input.setId] ?? input.setId } : input;
        const entry = { ...c, key: keyOf(c), userId: owner, rev: `${Date.now()}-${Math.random()}`, label } as OutboxEntry;
        const at = current.entries.findIndex(e => e.key === entry.key && e.userId === owner);
        if (at < 0) return { ...current, entries: [...current.entries, entry] };
        const old = current.entries[at];
        if ((entry.kind === 'set' || entry.kind === 'match') && 'values' in old) {
            entry.values = { ...old.values, ...entry.values } as typeof entry.values;
        }
        return { ...current, entries: current.entries.map((e, i) => (i === at ? entry : e)) };
    });
    sendLater(delayMs);
}

export function sendLater(delayMs: number) {
    const at = Date.now() + delayMs;
    if (timer && timerAt <= at) return;
    clearTimeout(timer);
    timerAt = at;
    timer = setTimeout(() => {
        timer = undefined;
        void flush();
    }, delayMs);
}

export function retryFailed() {
    change(current => ({ ...current, entries: current.entries.map(e => (e.userId === userId ? { ...e, error: undefined } : e)) }));
    sendLater(0);
}

/** Drops what the server refused, and everything in a set that could not be created. */
export function discardFailed() {
    change(current => {
        const failed = current.entries.filter(e => e.userId === userId && e.error);
        const sets = new Set(failed.flatMap(e => (e.kind === 'newSet' ? [e.setId] : [])));
        return { ...current, entries: current.entries.filter(e => !failed.includes(e) && !('setId' in e && sets.has(e.setId))) };
    });
}

/** Called once for every change the server has taken, before it leaves the outbox. */
export function onSent(listener: (change: OutboxEntry) => void): () => void {
    sentListeners.add(listener);
    return () => sentListeners.delete(listener);
}

/** Whose changes are sent. Those of someone else who used this device wait for that person. */
export function setOutboxUser(id: string | null) {
    if (id === userId) return;
    userId = id;
    listeners.forEach(l => l());
    if (id) sendLater(0);
}

async function send(entry: OutboxEntry): Promise<OutboxEntry> {
    switch (entry.kind) {
        case 'newSet': {
            const { set_id: _temporary, ...row } = entry.row;
            // An earlier try may have reached the server without its answer reaching us
            const existing = unwrap(
                await db.from<SetRow[]>('sets').select('*').eq('match_id', entry.matchId).eq('set_number', row.set_number).limit(1)
            )[0];
            return { ...entry, row: existing ?? unwrap(await db.from<SetRow>('sets').insert(row).select().single()) };
        }
        case 'set':
            unwrap(await db.from('sets').update(entry.values).eq('set_id', entry.setId).select('set_id').single());
            return entry;
        case 'stats':
            (await upsertSetPlayerStats(entry.rows)).forEach(unwrap);
            return entry;
        case 'match':
            unwrap(await api.put(`/api/matches/${entry.matchId}`, { match: entry.values }, SEND_TIMEOUT_MS));
            return entry;
        case 'newMatch':
            unwrap(await api.post('/api/matches', entry.body, SEND_TIMEOUT_MS));
            return entry;
    }
}

/** The set exists now: everything waiting for it gets the real id. */
function moveToRealSet(entry: OutboxEntry, realId: number): OutboxEntry {
    const moved = { ...entry, setId: realId } as OutboxEntry;
    if (moved.kind === 'stats') {
        const ids = { set_id: realId };
        moved.rows = {
            tech: { ...moved.rows.tech, ...ids },
            tactical: { ...moved.rows.tactical, ...ids },
            physicalMental: { ...moved.rows.physicalMental, ...ids },
        };
    }
    return { ...moved, key: keyOf(moved) };
}

function finished(entry: OutboxEntry, result: OutboxEntry) {
    sentListeners.forEach(l => l(result));
    change(current => {
        const entries = current.entries.filter(e => !(e.key === entry.key && e.rev === entry.rev && e.userId === entry.userId));
        if (entry.kind !== 'newSet' || result.kind !== 'newSet') return { ...current, entries };
        const realId = result.row.set_id;
        return {
            setIds: { ...current.setIds, [entry.setId]: realId },
            entries: entries.map(e => ('setId' in e && e.setId === entry.setId ? moveToRealSet(e, realId) : e)),
        };
    });
}

async function sendAll() {
    change(current => current); // pick up what other tabs did
    for (;;) {
        const entry = store.entries.find(e =>
            e.userId === userId && !e.error && !(e.kind !== 'newSet' && 'setId' in e && e.setId < 0));
        if (!entry) return;
        try {
            finished(entry, await send(entry));
        } catch (err) {
            const { message, status } = err as DbError;
            // No connection, signed out or too many requests: later. Anything else is a refusal.
            if (isConnectionError(err) || status === 401 || status === 429) {
                sendLater(RETRY_MS);
                return;
            }
            change(current => ({
                ...current,
                entries: current.entries.map(e => (e.key === entry.key && e.rev === entry.rev ? { ...e, error: message } : e)),
            }));
        }
    }
}

/** Sends everything that is waiting, now. */
export async function flush(): Promise<void> {
    if (sending) {
        sendAgain = true;
        return;
    }
    if (!userId || !isReachable() || !store.entries.some(e => e.userId === userId && !e.error)) return;
    sending = true;
    listeners.forEach(l => l());
    try {
        // One tab at a time, so nothing is sent twice or out of order
        if (navigator.locks) await navigator.locks.request(STORAGE_KEY, sendAll);
        else await sendAll();
    } finally {
        sending = false;
        listeners.forEach(l => l());
    }
    if (sendAgain) {
        sendAgain = false;
        sendLater(0);
    }
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export const outboxEntries = () => store.entries;

export function useOutbox(): { entries: OutboxEntry[]; sending: boolean } {
    const entries = useSyncExternalStore(subscribe, outboxEntries);
    const isSending = useSyncExternalStore(subscribe, () => sending);
    const owner = useSyncExternalStore(subscribe, () => userId);
    return { entries: entries.filter(e => e.userId === owner), sending: isSending };
}

if (typeof window !== 'undefined') {
    subscribeConnection(() => {
        if (isReachable()) sendLater(0);
    });
    window.addEventListener('storage', e => {
        if (e.key !== STORAGE_KEY) return;
        store = read() ?? store;
        listeners.forEach(l => l());
    });
    // Leaving the app: do not wait for the delay
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') void flush();
    });
}
