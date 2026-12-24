/**
 * Whether the TennisTrack server can be reached. The browser only knows if there
 * is a network at all, so failed and successful API calls (src/lib/db.ts) count
 * too, and while the server is out of reach it is asked again now and then.
 */
import { useSyncExternalStore } from 'react';

export const API_BASE = (import.meta.env?.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '';

/** AbortSignal.timeout, which phones from before 2023 do not have */
export function timeoutSignal(ms: number): AbortSignal {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
}

const inBrowser = typeof window !== 'undefined';
const FIRST_RETRY_MS = 5_000;
const LAST_RETRY_MS = 60_000;

let reachable = !inBrowser || navigator.onLine !== false;
let retryMs = FIRST_RETRY_MS;
let timer: ReturnType<typeof setTimeout> | undefined;
let checking = false;
const listeners = new Set<() => void>();

function set(next: boolean) {
    if (next) {
        clearTimeout(timer);
        retryMs = FIRST_RETRY_MS;
    }
    if (next === reachable) return;
    reachable = next;
    listeners.forEach(l => l());
}

async function check() {
    if (checking) return;
    checking = true;
    clearTimeout(timer);
    let ok = false;
    try {
        ok = (await fetch(`${API_BASE}/api/health`, { cache: 'no-store', signal: timeoutSignal(8_000) })).ok;
    } catch {
        // still no connection
    }
    checking = false;
    set(ok);
    if (!ok) {
        timer = setTimeout(check, retryMs);
        retryMs = Math.min(retryMs * 2, LAST_RETRY_MS);
    }
}

export const reportSuccess = () => set(true);

/** One failed call can be bad luck: ask once more before saying there is no connection. */
export const reportFailure = () => {
    if (inBrowser && reachable) void check();
};

export const isReachable = () => reachable;

export function subscribeConnection(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export const useReachable = () => useSyncExternalStore(subscribeConnection, isReachable);

if (inBrowser) {
    const checkSoon = () => {
        retryMs = FIRST_RETRY_MS;
        void check();
    };
    window.addEventListener('online', checkSoon);
    window.addEventListener('offline', () => {
        set(false);
        checkSoon();
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && !reachable) checkSoon();
    });
    if (!reachable) checkSoon();
}
