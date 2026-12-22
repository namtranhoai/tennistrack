/**
 * Counts password attempts per account, whatever address they come from, so
 * guessing from many addresses is stopped too. A correct password clears the
 * count. Kept in memory: a restart only gives a few extra tries.
 */
const MAX_ATTEMPTS = 20;
const WINDOW_MS = 15 * 60_000;
const MAX_TRACKED = 10_000;

const attempts = new Map<string, { count: number; since: number }>();

/** Call before checking the password. False when this account has had too many tries. */
export function takeLoginAttempt(email: string, now = Date.now()): boolean {
    const entry = attempts.get(email);
    if (entry && now - entry.since < WINDOW_MS) {
        if (entry.count >= MAX_ATTEMPTS) return false;
        entry.count++;
        return true;
    }
    if (attempts.size >= MAX_TRACKED) {
        for (const [key, e] of attempts) if (now - e.since >= WINDOW_MS) attempts.delete(key);
        // Still full: drop the oldest entry (a Map keeps insertion order).
        if (attempts.size >= MAX_TRACKED) attempts.delete(attempts.keys().next().value as string);
    }
    attempts.delete(email);
    attempts.set(email, { count: 1, since: now });
    return true;
}

export function clearLoginAttempts(email: string): void {
    attempts.delete(email);
}
