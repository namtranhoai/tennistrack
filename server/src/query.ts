/**
 * A small, safe query endpoint used by the frontend's data client.
 *
 * The client sends a structured description (table, select string, filters,
 * values...). This file turns it into parameterised SQL: table and column
 * names are checked against the database catalog, values are always bound
 * parameters, and every statement is limited by the access rules in
 * policies.ts. The select syntax is the subset of PostgREST the app uses:
 *   "*, match_players!inner(*, players:player_id(full_name)), sets(*)"
 */
import type { PoolClient } from 'pg';
import { pool } from './db.js';
import { TABLES, findRelation } from './policies.js';
import { saveDeleted } from './trash.js';

export class ApiError extends Error {
    constructor(public status: number, message: string, public code?: string) {
        super(message);
    }
}

// ---------------------------------------------------------------------
// Catalog: known columns per table (loaded once)
// ---------------------------------------------------------------------
let columnCache: Map<string, Set<string>> | null = null;

export async function loadColumns(): Promise<Map<string, Set<string>>> {
    if (columnCache) return columnCache;
    const { rows } = await pool.query<{ table_name: string; column_name: string }>(
        `select table_name, column_name from information_schema.columns
         where table_schema = current_schema() and table_name = any($1)`,
        [Object.keys(TABLES)]
    );
    const map = new Map<string, Set<string>>();
    for (const r of rows) {
        if (!map.has(r.table_name)) map.set(r.table_name, new Set());
        map.get(r.table_name)!.add(r.column_name);
    }
    columnCache = map;
    return map;
}

function q(ident: string): string {
    return `"${ident.replace(/"/g, '""')}"`;
}

// ---------------------------------------------------------------------
// Select string parser
// ---------------------------------------------------------------------
export interface SelectNode {
    star: boolean;
    columns: string[];
    embeds: EmbedNode[];
}
export interface EmbedNode {
    alias: string;
    name: string;
    inner: boolean;
    select: SelectNode;
}

function splitTopLevel(s: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let cur = '';
    for (const ch of s) {
        if (ch === '(') depth++;
        if (ch === ')') depth--;
        if (ch === ',' && depth === 0) {
            parts.push(cur);
            cur = '';
        } else cur += ch;
    }
    if (depth !== 0) throw new ApiError(400, 'Unbalanced parentheses in select');
    if (cur.trim()) parts.push(cur);
    return parts.map(p => p.trim()).filter(Boolean);
}

export function parseSelect(input: string | undefined | null): SelectNode {
    const node: SelectNode = { star: false, columns: [], embeds: [] };
    const text = (input ?? '*').replace(/\s+/g, ' ').trim() || '*';
    for (const part of splitTopLevel(text)) {
        const open = part.indexOf('(');
        if (open === -1) {
            if (part === '*') node.star = true;
            else node.columns.push(part);
            continue;
        }
        if (!part.endsWith(')')) throw new ApiError(400, `Bad embed: ${part}`);
        let head = part.slice(0, open).trim();
        const inner = part.slice(open + 1, -1);
        let isInner = false;
        if (head.endsWith('!inner')) {
            isInner = true;
            head = head.slice(0, -'!inner'.length);
        }
        let alias = head;
        let name = head;
        const colon = head.indexOf(':');
        if (colon !== -1) {
            alias = head.slice(0, colon).trim();
            name = head.slice(colon + 1).trim();
        }
        node.embeds.push({ alias, name, inner: isInner, select: parseSelect(inner) });
    }
    return node;
}

// ---------------------------------------------------------------------
// Request shape
// ---------------------------------------------------------------------
export interface Filter {
    column: string;
    op: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'is';
    value: unknown;
}
export interface QueryRequest {
    table: string;
    action: 'select' | 'insert' | 'update' | 'upsert' | 'delete';
    select?: string | null;
    returning?: boolean;
    filters?: Filter[];
    order?: { column: string; ascending?: boolean }[];
    limit?: number | null;
    offset?: number | null;
    single?: 'one' | 'maybe' | null;
    values?: Record<string, unknown> | Record<string, unknown>[];
    onConflict?: string | null;
}

class Sql {
    params: unknown[] = [];
    aliasN = 0;
    constructor(public userId: string) {}
    p(v: unknown): string {
        this.params.push(v);
        return `$${this.params.length}`;
    }
    alias(): string {
        return `e${++this.aliasN}`;
    }
    userParam: string | null = null;
    rule(rule: string, alias: string): string {
        // Only bind the user id when the rule uses it: an unused parameter has no type.
        if (!this.userParam && /\bU\b/.test(rule)) this.userParam = this.p(this.userId);
        return `(${rule.replace(/\ba\./g, `${alias}.`).replace(/\bU\b/g, `${this.userParam}::uuid`)})`;
    }
}

async function cols(table: string): Promise<Set<string>> {
    let set = (await loadColumns()).get(table);
    if (!set) {
        // Schema may have been applied after start-up: reload the catalog once.
        columnCache = null;
        set = (await loadColumns()).get(table);
    }
    if (!set) throw new ApiError(400, `Unknown table: ${table}`);
    return set;
}

async function checkColumn(table: string, column: string): Promise<string> {
    if (!(await cols(table)).has(column)) throw new ApiError(400, `Unknown column ${table}.${column}`);
    return column;
}

const OPS: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' };

async function filterSql(sql: Sql, table: string, alias: string, f: Filter): Promise<string> {
    const col = `${alias}.${q(await checkColumn(table, f.column))}`;
    if (f.op === 'in') {
        if (!Array.isArray(f.value)) throw new ApiError(400, 'in() needs an array');
        return `${col}::text = any(${sql.p(f.value.map(v => (v === null ? null : String(v))))}::text[])`;
    }
    if (f.op === 'is' || ((f.op === 'eq' || f.op === 'neq') && f.value === null)) {
        const not = f.op === 'neq' ? ' not' : '';
        if (f.value === null) return `${col} is${not} null`;
        if (f.value === true) return `${col} is${not} true`;
        if (f.value === false) return `${col} is${not} false`;
        throw new ApiError(400, 'is() only accepts null, true or false');
    }
    const op = OPS[f.op];
    if (!op) throw new ApiError(400, `Unsupported filter: ${f.op}`);
    // Compare as text on the parameter side and let Postgres cast to the column type.
    return `${col} ${op} ${sql.p(f.value === undefined ? null : f.value)}`;
}

/** Splits filters into this level's and the ones aimed at embeds (`rel.col`). */
function partitionFilters(filters: Filter[]): { own: Filter[]; nested: Map<string, Filter[]> } {
    const own: Filter[] = [];
    const nested = new Map<string, Filter[]>();
    for (const f of filters) {
        const dot = f.column.indexOf('.');
        if (dot === -1) own.push(f);
        else {
            const key = f.column.slice(0, dot);
            if (!nested.has(key)) nested.set(key, []);
            nested.get(key)!.push({ ...f, column: f.column.slice(dot + 1) });
        }
    }
    return { own, nested };
}

/**
 * Builds a jsonb expression for one row of `table` (alias already in scope),
 * plus extra WHERE conditions for !inner embeds.
 */
async function rowObject(
    sql: Sql,
    table: string,
    alias: string,
    node: SelectNode,
    nestedFilters: Map<string, Filter[]>
): Promise<{ expr: string; innerConds: string[] }> {
    const parts: string[] = [];
    const innerConds: string[] = [];
    let base = "'{}'::jsonb";
    if (node.star) base = `to_jsonb(${alias})`;
    const pairs: string[] = [];
    for (const c of node.columns) {
        await checkColumn(table, c);
        pairs.push(`${sql.p(c)}::text, ${alias}.${q(c)}`);
    }
    for (const emb of node.embeds) {
        const rel = findRelation(table, emb.name);
        if (!rel) throw new ApiError(400, `Unknown relation ${table}.${emb.name}`);
        const child = sql.alias();
        const filters = nestedFilters.get(emb.alias) ?? nestedFilters.get(emb.name) ?? [];
        const { own, nested } = partitionFilters(filters);
        const conds = [
            `${child}.${q(rel.targetCol)} = ${alias}.${q(rel.parentCol)}`,
            sql.rule(TABLES[rel.target].read, child),
        ];
        for (const f of own) conds.push(await filterSql(sql, rel.target, child, f));
        const sub = await rowObject(sql, rel.target, child, emb.select, nested);
        conds.push(...sub.innerConds);
        const from = `from ${q(rel.target)} ${child} where ${conds.join(' and ')}`;
        const value =
            rel.kind === 'many'
                ? `coalesce((select jsonb_agg(${sub.expr}) ${from}), '[]'::jsonb)`
                : `(select ${sub.expr} ${from} limit 1)`;
        pairs.push(`${sql.p(emb.alias)}::text, ${value}`);
        if (emb.inner) innerConds.push(`exists (select 1 ${from})`);
    }
    // jsonb_build_object takes at most 100 arguments: chunk it.
    for (let i = 0; i < pairs.length; i += 40) {
        parts.push(`jsonb_build_object(${pairs.slice(i, i + 40).join(', ')})`);
    }
    return { expr: [base, ...parts].join(' || '), innerConds };
}

async function buildSelect(
    sql: Sql,
    req: Pick<QueryRequest, 'table' | 'select' | 'filters' | 'order' | 'limit' | 'offset'>
): Promise<string> {
    const table = req.table;
    const alias = sql.alias();
    const node = parseSelect(req.select);
    const { own, nested } = partitionFilters(req.filters ?? []);
    const { expr, innerConds } = await rowObject(sql, table, alias, node, nested);
    const conds = [sql.rule(TABLES[table].read, alias), ...innerConds];
    for (const f of own) conds.push(await filterSql(sql, table, alias, f));
    let orderSql = '';
    if (req.order?.length) {
        const items: string[] = [];
        for (const o of req.order) {
            items.push(`${alias}.${q(await checkColumn(table, o.column))} ${o.ascending === false ? 'desc' : 'asc'}`);
        }
        orderSql = ` order by ${items.join(', ')}`;
    }
    let limitSql = '';
    if (req.limit != null) limitSql += ` limit ${sql.p(Math.max(0, Math.floor(Number(req.limit))))}`;
    if (req.offset != null) limitSql += ` offset ${sql.p(Math.max(0, Math.floor(Number(req.offset))))}`;
    return `select coalesce(jsonb_agg(r.j), '[]'::jsonb) as data from (
        select ${expr} as j from ${q(table)} ${alias}
        where ${conds.join(' and ')}${orderSql}${limitSql}
    ) r`;
}

/** Error code for .single() with zero or several rows; the frontend checks for it (src/lib/db.ts). */
const NOT_SINGLE_ROW = 'PGRST116';

function applySingle(rows: unknown[], single: QueryRequest['single']): unknown {
    if (!single) return rows;
    if (rows.length === 1) return rows[0];
    if (rows.length === 0 && single === 'maybe') return null;
    throw new ApiError(
        406,
        rows.length === 0 ? 'JSON object requested, multiple (or no) rows returned' : 'Multiple rows returned',
        NOT_SINGLE_ROW
    );
}

async function runSelect(client: PoolClient, userId: string, req: QueryRequest): Promise<unknown> {
    const sql = new Sql(userId);
    const text = await buildSelect(sql, req);
    const { rows } = await client.query(text, sql.params);
    return applySingle(rows[0].data as unknown[], req.single);
}

/** Filled by a write: the primary keys of the rows it touched (for the activity log). */
export interface WriteInfo {
    ids: unknown[];
}

/**
 * Columns only dedicated routes may write. Raw writes through /api/query
 * silently drop them, so forms that send back a whole row keep working.
 */
const PROTECTED_COLUMNS: Record<string, string[]> = {
    players: ['user_id', 'public_token'], // server/src/players.ts
};

/** Tables whose created_by is always the user who inserts the row: access rules depend on it. */
const OWNED_TABLES = ['matches', 'tournaments'];

function withoutProtected(table: string, row: Record<string, unknown>): Record<string, unknown> {
    const cols = OWNED_TABLES.includes(table) ? ['created_by'] : PROTECTED_COLUMNS[table];
    if (!cols) return row;
    const out = { ...row };
    for (const c of cols) delete out[c];
    return out;
}

async function runWrite(client: PoolClient, userId: string, req: QueryRequest, info?: WriteInfo): Promise<unknown> {
    const def = TABLES[req.table];
    const table = q(req.table);
    const pk = q(def.pk);
    const sql = new Sql(userId);
    let ids: unknown[] = [];

    if (req.action === 'insert' || req.action === 'upsert') {
        const rows = (Array.isArray(req.values) ? req.values : req.values ? [req.values] : [])
            .map(r => withoutProtected(req.table, r as Record<string, unknown>));
        if (rows.length === 0) return req.single ? null : [];
        if (OWNED_TABLES.includes(req.table)) for (const r of rows) r.created_by = userId;
        const keys = new Set<string>();
        for (const r of rows) for (const k of Object.keys(r)) keys.add(k);
        const columns: string[] = [];
        for (const k of keys) columns.push(q(await checkColumn(req.table, k)));
        const colList = columns.join(', ');
        const alias = sql.alias();
        let mustWriteAll = false;
        let text = `insert into ${table} as ${alias} (${colList})
            select ${colList} from jsonb_populate_recordset(null::${table}, ${sql.p(JSON.stringify(rows))}::jsonb)`;
        if (req.action === 'upsert') {
            const conflict = (req.onConflict || def.pk).split(',').map(s => s.trim()).filter(Boolean);
            for (const c of conflict) await checkColumn(req.table, c);
            const updates = [...keys].filter(k => !conflict.includes(k) && !(k === 'created_by' && OWNED_TABLES.includes(req.table))).map(k => `${q(k)} = excluded.${q(k)}`);
            // An upsert that hits an existing row is an update of that row, so the
            // user must be allowed to modify it as it is now. Checking only the
            // result would let anyone pull another team's row into their own.
            mustWriteAll = updates.length > 0;
            text += ` on conflict (${conflict.map(q).join(', ')}) do ${
                mustWriteAll ? `update set ${updates.join(', ')} where ${sql.rule(def.modify, alias)}` : 'nothing'
            }`;
        }
        text += ` returning ${pk} as id`;
        const res = await client.query(text, sql.params);
        ids = res.rows.map(r => r.id);
        if (mustWriteAll && ids.length < rows.length) {
            throw new ApiError(403, `row of table "${req.table}" cannot be changed by this user`, '42501');
        }
        await assertRule(client, userId, req.table, def.insert, ids);
    } else if (req.action === 'update') {
        const values = withoutProtected(req.table, ((Array.isArray(req.values) ? req.values[0] : req.values) ?? {}) as Record<string, unknown>);
        const keys = Object.keys(values);
        if (keys.length === 0) throw new ApiError(400, 'Nothing to update');
        const alias = sql.alias();
        const sets: string[] = [];
        for (const k of keys) {
            await checkColumn(req.table, k);
            sets.push(`${q(k)} = v.${q(k)}`);
        }
        const conds = [sql.rule(def.modify, alias)];
        for (const f of req.filters ?? []) conds.push(await filterSql(sql, req.table, alias, f));
        const text = `update ${table} ${alias} set ${sets.join(', ')}
            from jsonb_populate_record(null::${table}, ${sql.p(JSON.stringify(values))}::jsonb) v
            where ${conds.join(' and ')} returning ${alias}.${pk} as id`;
        const res = await client.query(text, sql.params);
        ids = res.rows.map(r => r.id);
        await assertRule(client, userId, req.table, def.modify, ids);
    } else if (req.action === 'delete') {
        const alias = sql.alias();
        const conds = [sql.rule(def.remove ?? def.modify, alias)];
        for (const f of req.filters ?? []) conds.push(await filterSql(sql, req.table, alias, f));
        if ((req.filters ?? []).length === 0) throw new ApiError(400, 'Delete needs a filter');
        const found = await client.query(`select ${alias}.${pk} as id from ${table} ${alias} where ${conds.join(' and ')} for update`, sql.params);
        ids = found.rows.map(r => r.id);
        await saveDeleted(client, req.table, ids, userId);
        await client.query(`delete from ${table} where ${pk}::text = any($1::text[])`, [ids.map(String)]);
        if (info) info.ids = ids;
        return null;
    }

    if (info) info.ids = ids;
    if (!req.returning) return null;
    const rows = ids.length
        ? await runSelect(client, userId, {
              table: req.table,
              action: 'select',
              select: req.select,
              filters: [{ column: def.pk, op: 'in', value: ids }],
          })
        : [];
    return applySingle(rows as unknown[], req.single);
}

/** Fails (and so rolls back) if any written row breaks the rule. */
async function assertRule(client: PoolClient, userId: string, table: string, rule: string, ids: unknown[]) {
    if (ids.length === 0) return;
    const sql = new Sql(userId);
    const alias = sql.alias();
    const text = `select count(*)::int as bad from ${q(table)} ${alias}
        where ${alias}.${q(TABLES[table].pk)}::text = any(${sql.p(ids.map(String))}::text[])
          and not coalesce(${sql.rule(rule, alias)}, false)`;
    const { rows } = await client.query(text, sql.params);
    if (rows[0].bad > 0) {
        throw new ApiError(403, `new row violates access rules for table "${table}"`, '42501');
    }
}

type RunWrite = (req: QueryRequest, info?: WriteInfo) => Promise<unknown>;

/** Runs several writes as one: if any fails, none is kept. */
export async function runWrites<T>(userId: string, fn: (run: RunWrite) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
        await client.query('begin');
        try {
            const result = await fn((req, info) => runWrite(client, userId, req, info));
            await client.query('commit');
            return result;
        } catch (err) {
            await client.query('rollback');
            throw err;
        }
    } finally {
        client.release();
    }
}

export async function executeQuery(userId: string, req: QueryRequest, info?: WriteInfo): Promise<unknown> {
    if (!req || typeof req.table !== 'string' || !TABLES[req.table]) {
        throw new ApiError(400, `Unknown table: ${req?.table}`);
    }
    if (req.action === 'select') {
        const client = await pool.connect();
        try {
            return await runSelect(client, userId, req);
        } finally {
            client.release();
        }
    }
    if (!['insert', 'update', 'upsert', 'delete'].includes(req.action)) {
        throw new ApiError(400, `Unknown action: ${req.action}`);
    }
    return runWrites(userId, run => run(req, info));
}
