/**
 * Data client for the TennisTrack API (server/).
 *
 * It keeps the query-builder style the app already used
 * (db.from('players').select('*').eq('team_id', id).order('full_name')),
 * but every call goes to our own backend at /api, which checks the session
 * cookie and the team access rules before touching PostgreSQL.
 */
import { API_BASE, reportFailure, reportSuccess, timeoutSignal } from './connection';
import { tr } from './i18n';

/** A phone on a bad signal can wait for minutes: give up after this and say so. */
const TIMEOUT_MS = 30_000;

export class DbError extends Error {
    code: string | null;
    details: string | null;
    /** HTTP status, or null when there was no answer */
    status: number | null;
    constructor(message: string, code: string | null = null, details: string | null = null, status: number | null = null) {
        super(message);
        this.status = status;
        this.name = 'DbError';
        this.code = code;
        this.details = details;
    }
}

/** Error code the API returns when .single() finds zero or several rows. */
export const NOT_SINGLE_ROW = 'PGRST116';

const NO_CONNECTION = 'no_connection';

/** The server could not be reached (nothing is known to be saved), as opposed to refusing the request. */
export function isConnectionError(err: unknown): boolean {
    return err instanceof DbError && err.code === NO_CONNECTION;
}

/** fetch() for JSON calls: throws a "no connection" DbError when no answer came from the API. */
async function send(path: string, init: RequestInit, timeoutMs = TIMEOUT_MS): Promise<{ res: Response; json: any }> {
    try {
        const res = await fetch(`${API_BASE}${path}`, { ...init, credentials: 'include', signal: timeoutSignal(timeoutMs) });
        // 502-504 and 52x come from the proxies in front of the API when it is down
        if ((res.status >= 502 && res.status <= 504) || res.status >= 520) throw new Error(`HTTP ${res.status}`);
        const json = await res.json().catch(err => {
            if (err instanceof SyntaxError) return null;
            throw err; // the connection dropped halfway
        });
        reportSuccess();
        return { res, json };
    } catch {
        reportFailure();
        throw new DbError(tr('No connection to the server. Check your network and try again.'), NO_CONNECTION);
    }
}

export interface DbResult<T = any> {
    data: T;
    error: DbError | null;
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

async function request<T>(method: Method, path: string, body?: unknown, timeoutMs?: number): Promise<DbResult<T>> {
    try {
        const hasBody = method === 'POST' || method === 'PUT' || method === 'PATCH';
        const { res, json } = await send(path, {
            method,
            headers: hasBody ? { 'Content-Type': 'application/json' } : undefined,
            body: hasBody ? JSON.stringify(body ?? {}) : undefined,
        }, timeoutMs);
        if (!res.ok) {
            return {
                data: null as T,
                error: new DbError(tr(json?.message || res.statusText), json?.code ?? null, json?.details ?? null, res.status),
            };
        }
        return { data: (json?.data ?? null) as T, error: null };
    } catch (err) {
        return { data: null as T, error: err instanceof DbError ? err : new DbError((err as Error).message) };
    }
}

function post<T>(path: string, body: unknown): Promise<DbResult<T>> {
    return request<T>('POST', path, body);
}

/** Plain JSON calls to API routes that are not table queries (e.g. team members). */
export const api = {
    get: <T = unknown>(path: string) => request<T>('GET', path),
    post: <T = unknown>(path: string, body?: unknown, timeoutMs?: number) => request<T>('POST', path, body, timeoutMs),
    put: <T = unknown>(path: string, body?: unknown, timeoutMs?: number) => request<T>('PUT', path, body, timeoutMs),
    patch: <T = unknown>(path: string, body?: unknown) => request<T>('PATCH', path, body),
    delete: <T = unknown>(path: string) => request<T>('DELETE', path),
};

type Op = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'is';

class QueryBuilder<T = any> implements PromiseLike<DbResult<T>> {
    private req: {
        table: string;
        action: 'select' | 'insert' | 'update' | 'upsert' | 'delete';
        select?: string;
        returning?: boolean;
        filters: { column: string; op: Op; value: unknown }[];
        order: { column: string; ascending: boolean }[];
        limit?: number;
        offset?: number;
        single?: 'one' | 'maybe';
        values?: unknown;
        onConflict?: string;
    };

    constructor(table: string) {
        this.req = { table, action: 'select', filters: [], order: [] };
    }

    select(columns = '*'): this {
        if (this.req.action === 'select') this.req.select = columns;
        else {
            this.req.returning = true;
            this.req.select = columns;
        }
        return this;
    }
    insert(values: unknown): this {
        this.req.action = 'insert';
        this.req.values = values;
        return this;
    }
    upsert(values: unknown, options?: { onConflict?: string }): this {
        this.req.action = 'upsert';
        this.req.values = values;
        this.req.onConflict = options?.onConflict;
        return this;
    }
    update(values: unknown): this {
        this.req.action = 'update';
        this.req.values = values;
        return this;
    }
    delete(): this {
        this.req.action = 'delete';
        return this;
    }

    private filter(column: string, op: Op, value: unknown): this {
        this.req.filters.push({ column, op, value });
        return this;
    }
    eq(column: string, value: unknown) { return this.filter(column, 'eq', value); }
    neq(column: string, value: unknown) { return this.filter(column, 'neq', value); }
    gt(column: string, value: unknown) { return this.filter(column, 'gt', value); }
    gte(column: string, value: unknown) { return this.filter(column, 'gte', value); }
    lt(column: string, value: unknown) { return this.filter(column, 'lt', value); }
    lte(column: string, value: unknown) { return this.filter(column, 'lte', value); }
    in(column: string, values: unknown[]) { return this.filter(column, 'in', values); }
    is(column: string, value: null | boolean) { return this.filter(column, 'is', value); }

    order(column: string, options?: { ascending?: boolean }): this {
        this.req.order.push({ column, ascending: options?.ascending !== false });
        return this;
    }
    limit(count: number): this {
        this.req.limit = count;
        return this;
    }
    range(from: number, to: number): this {
        this.req.offset = from;
        this.req.limit = to - from + 1;
        return this;
    }
    single(): this {
        this.req.single = 'one';
        return this;
    }
    maybeSingle(): this {
        this.req.single = 'maybe';
        return this;
    }

    then<R1 = DbResult<T>, R2 = never>(
        onfulfilled?: ((value: DbResult<T>) => R1 | PromiseLike<R1>) | null,
        onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null
    ): PromiseLike<R1 | R2> {
        return post<T>('/api/query', this.req).then(onfulfilled, onrejected);
    }
}

// ---------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------
export interface AppUser {
    id: string;
    email: string;
    user_metadata: { full_name?: string | null };
    created_at?: string;
    /** Set after an admin created the account or reset its password. */
    must_change_password?: boolean;
}

type AuthEvent = 'SIGNED_IN' | 'SIGNED_OUT';
type AuthListener = (event: AuthEvent, session: { user: AppUser } | null) => void;
const listeners = new Set<AuthListener>();
let currentUser: AppUser | null | undefined;

function notify(event: AuthEvent) {
    const session = currentUser ? { user: currentUser } : null;
    listeners.forEach(l => l(event, session));
}

async function authCall(path: string, body?: unknown): Promise<{ user: AppUser | null; error: DbError | null }> {
    try {
        const { res, json } = await send(path, {
            method: body === undefined ? 'GET' : 'POST',
            headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (!res.ok) return { user: null, error: new DbError(tr(json?.message || res.statusText), json?.code ?? null, null, res.status) };
        return { user: json?.user ?? null, error: null };
    } catch (err) {
        return { user: null, error: err instanceof DbError ? err : new DbError((err as Error).message) };
    }
}

const auth = {
    async getSession() {
        if (currentUser === undefined) {
            const { user, error } = await authCall('/api/auth/me');
            if (error) return { data: { session: null }, error };
            currentUser = user;
        }
        return { data: { session: currentUser ? { user: currentUser } : null }, error: null };
    },
    async getUser() {
        const { data, error } = await auth.getSession();
        return { data: { user: data.session?.user ?? null }, error };
    },
    async signUp({ email, password, options }: { email: string; password: string; options?: { data?: { full_name?: string } } }) {
        const { user, error } = await authCall('/api/auth/signup', { email, password, full_name: options?.data?.full_name });
        if (error) return { data: { user: null, session: null }, error };
        currentUser = user;
        notify('SIGNED_IN');
        return { data: { user, session: user ? { user } : null }, error: null };
    },
    async signInWithPassword({ email, password }: { email: string; password: string }) {
        const { user, error } = await authCall('/api/auth/login', { email, password });
        if (error) return { data: { user: null, session: null }, error };
        currentUser = user;
        notify('SIGNED_IN');
        return { data: { user, session: user ? { user } : null }, error: null };
    },
    async changePassword(currentPassword: string, newPassword: string) {
        const { user, error } = await authCall('/api/auth/change-password', {
            current_password: currentPassword,
            new_password: newPassword,
        });
        if (error) return { data: { user: null }, error };
        currentUser = user;
        notify('SIGNED_IN');
        return { data: { user }, error: null };
    },
    /** Uses a "forgot password" link: sets the new password and signs in. */
    async resetPassword(token: string, newPassword: string) {
        const { user, error } = await authCall('/api/auth/reset-password', { token, new_password: newPassword });
        if (error) return { data: { user: null }, error };
        currentUser = user;
        notify('SIGNED_IN');
        return { data: { user }, error: null };
    },
    async signOut() {
        const { error } = await authCall('/api/auth/logout', {});
        // The session cookie is still there: saying "signed out" would be wrong
        if (isConnectionError(error)) return { error };
        currentUser = null;
        notify('SIGNED_OUT');
        return { error };
    },
    onAuthStateChange(listener: AuthListener) {
        listeners.add(listener);
        return { data: { subscription: { unsubscribe: () => listeners.delete(listener) } } };
    },
};

// ---------------------------------------------------------------------
// Uploads
// ---------------------------------------------------------------------
export async function uploadAvatar(file: File): Promise<string> {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${API_BASE}/api/uploads/avatar`, { method: 'POST', credentials: 'include', body: form });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(json?.message || 'Failed to upload image');
    return `${API_BASE}${json.data.url}`;
}

/** Turns a stored /uploads/... path into a URL the browser can load. */
export function assetUrl(pathOrUrl: string | null | undefined): string | null {
    if (!pathOrUrl) return null;
    return /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : `${API_BASE}${pathOrUrl}`;
}

const POSTER_MAX_BYTES = 5 * 1024 * 1024;
const POSTER_MAX_SIDE = 2000;

/** Phone photos are often 4-10MB: scale big images down to a 2000px JPEG before upload. */
async function shrinkPoster(file: File): Promise<Blob> {
    if (file.size <= 1.5 * 1024 * 1024 || typeof createImageBitmap !== 'function') return file;
    try {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, POSTER_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) return file;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
        return blob && blob.size < file.size ? blob : file;
    } catch {
        return file;
    }
}

/** Uploads a tournament poster for the team; returns the stored path (/uploads/posters/...). */
export async function uploadPoster(teamId: string, file: File): Promise<string> {
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.type)) {
        throw new Error('Choose a JPG, PNG or WebP image');
    }
    const body = await shrinkPoster(file);
    if (body.size > POSTER_MAX_BYTES) throw new Error('Poster must be 5MB or smaller');
    const form = new FormData();
    form.append('file', body, body === file ? file.name : 'poster.jpg');
    const res = await fetch(`${API_BASE}/api/uploads/poster?team_id=${encodeURIComponent(teamId)}`, {
        method: 'POST',
        credentials: 'include',
        body: form,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(json?.message || 'Failed to upload poster');
    return json.data.url as string;
}

export const db = {
    from<T = any>(table: string) {
        return new QueryBuilder<T>(table);
    },
    rpc<T = any>(name: string, args?: Record<string, unknown>) {
        return post<T>(`/api/rpc/${encodeURIComponent(name)}`, args ?? {});
    },
    auth,
};
