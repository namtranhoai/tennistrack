// The club fund, end to end against a real API process.
// Uses its own database next to TEST_DATABASE_URL (same server, name + "_fund"),
// which it drops and creates. Email is off.
//   TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/tennistrack_test npm test
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import pgPkg from 'pg';

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.TEST_DATABASE_URL;
if (!base) { console.error('Set TEST_DATABASE_URL'); process.exit(1); }
const url = new URL(base);
const dbName = `${url.pathname.slice(1)}_fund`;
if (!/test|e2e/i.test(dbName)) { console.error('The test database name must contain "test"'); process.exit(1); }
url.pathname = `/${dbName}`;
const API = 'http://127.0.0.1:3932';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
let server;

function session() {
    let cookies = new Map();
    const call = async (method, p, body) => {
        const res = await fetch(API + p, {
            method,
            headers: { ...(body ? { 'content-type': 'application/json' } : {}), cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; ') },
            body: body ? JSON.stringify(body) : undefined,
        });
        for (const set of res.headers.getSetCookie()) {
            const [pair] = set.split(';');
            const i = pair.indexOf('=');
            cookies.set(pair.slice(0, i), pair.slice(i + 1));
        }
        return { status: res.status, json: await res.json().catch(() => null) };
    };
    return { call, q: async b => (await call('POST', '/api/query', b)).json.data };
}

async function check(name, fn) {
    try { await fn(); console.log('ok  ', name); }
    catch (e) { failures++; console.log('FAIL', name, '\n     ', e.message); }
}

const day = n => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);

async function main() {
    const admin = new pgPkg.Client({ connectionString: base });
    await admin.connect();
    await admin.query(`drop database if exists "${dbName}"`);
    await admin.query(`create database "${dbName}"`);
    await admin.end();
    const db = new pgPkg.Client({ connectionString: url.toString() });
    await db.connect();
    const schema = fs.readFileSync(`${SERVER}/db/schema.sql`, 'utf8');
    await db.query(schema);
    await db.query(schema);
    server = spawn(process.execPath, [`${SERVER}/node_modules/tsx/dist/cli.mjs`, `${SERVER}/src/index.ts`], {
        env: { ...process.env, DATABASE_URL: url.toString(), JWT_SECRET: 'z'.repeat(40), PORT: '3932', COOKIE_SECURE: 'false', LOG_LEVEL: process.env.T_LOG || 'fatal',
            UPLOAD_DIR: path.join(SERVER, 'test', '.uploads'), RESEND_API_KEY: '', NOTIFY_TICK_MS: '250', NOTIFY_TIMEZONE: 'UTC', NOTIFY_REMINDER_HOUR: '0' },
        stdio: ['ignore', 'inherit', 'inherit'],
    });
    for (let i = 0; i < 60; i++) {
        try { if ((await fetch(`${API}/api/health`)).ok) break; } catch {}
        await sleep(500);
    }
    try { await run(db); } finally { await db.end(); }
}

async function run(db) {
    const A = session(), B = session(), V = session(), X = session();
    let team, pA, pB, pV, pGuest, duesId;
    const signup = async (s, name) => {
        const r = await s.call('POST', '/api/auth/signup', { email: `${name.toLowerCase()}@x.test`, password: 'secret1', full_name: name });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        return r.json.user.id;
    };
    const fund = async (s = A) => (await s.call('GET', `/api/teams/${team}/fund`)).json.data;
    const post = (s, what, body) => s.call('POST', `/api/teams/${team}/fund/${what}`, body);
    const entry = change => ({ kind: 'income', entry_date: day(-5), amount_cents: 10000, description: 'Opening balance', ...change });
    const dues = change => ({ title: 'Yearly fee', due_date: day(10), notes: 'Cash to Alice', player_ids: [pA, pB, pV, pGuest], amount_cents: 5000, ...change });
    const charge = async player => (await fund()).dues.find(d => d.id === duesId).charges.find(c => c.player_id === player);
    const pay = async (player, paid_on, s = A) => s.call('PATCH', `/api/fund/charges/${(await charge(player)).id}`, { paid_on });
    const notes = async s => (await s.call('GET', '/api/notifications?limit=50')).json.data.items.filter(n => n.type === 'fund_due');

    await check('setup: admin, member, viewer, outsider and their players', async () => {
        const a = await signup(A, 'Alice'), b = await signup(B, 'Bob'), v = await signup(V, 'Vera');
        await signup(X, 'Xavier');
        team = (await A.q({ table: 'teams', action: 'insert', values: { name: 'Club', created_by: a }, returning: true, single: 'one' })).id;
        await A.q({ table: 'team_members', action: 'insert', values: { team_id: team, user_id: a, role: 'admin', status: 'approved' } });
        await db.query("insert into team_members (team_id, user_id, role, status) values ($1, $2, 'member', 'approved'), ($1, $3, 'viewer', 'approved')", [team, b, v]);
        const add = async (name, user) => Number((await db.query('insert into players (full_name, team_id, user_id) values ($1, $2, $3) returning player_id', [name, team, user])).rows[0].player_id);
        pA = await add('Alice', a);
        pB = await add('Bob', b);
        pV = await add('Vera', v);
        pGuest = await add('Guest', null);
    });

    await check('transactions: admins only, checked, and they make the balance', async () => {
        assert.equal((await post(B, 'entries', entry())).status, 403);
        assert.equal((await post(X, 'entries', entry())).status, 404);
        for (const bad of [{ kind: 'dues' }, { entry_date: '2026-02-31' }, { amount_cents: 0 }, { amount_cents: 1.5 }, { amount_cents: '100' }, { amount_cents: 1e10 }, { description: ' ' }]) {
            assert.equal((await post(A, 'entries', entry(bad))).status, 400, JSON.stringify(bad));
        }
        assert.equal((await post(A, 'entries', entry())).status, 200);
        const { id } = (await post(A, 'entries', entry({ kind: 'expense', amount_cents: 4000, description: 'Balls', entry_date: day(-1) }))).json.data;
        assert.equal((await fund()).balance_cents, 6000);
        assert.equal((await B.call('PATCH', `/api/fund/entries/${id}`, entry())).status, 403);
        assert.equal((await B.call('DELETE', `/api/fund/entries/${id}`)).status, 403);
        assert.equal((await X.call('DELETE', `/api/fund/entries/${id}`)).status, 404);
        assert.equal((await A.call('PATCH', `/api/fund/entries/${id}`, entry({ kind: 'expense', amount_cents: 2550, description: 'Balls', entry_date: day(-1) }))).status, 200);
        const f = await fund(V);
        assert.deepEqual([f.balance_cents, f.transactions.map(t => t.description), f.transactions[0].recorded_by], [7450, ['Balls', 'Opening balance'], null]);
        assert.equal((await fund()).transactions[0].recorded_by, 'Alice');
        assert.equal((await X.call('GET', `/api/teams/${team}/fund`)).status, 404);
    });

    await check('dues: everyone is told; only admins see who has not paid', async () => {
        assert.equal((await post(B, 'dues', dues())).status, 403);
        for (const bad of [{ title: '' }, { due_date: 'soon' }, { player_ids: [] }, { player_ids: [pA, pA] }, { player_ids: ['1'] }, { amount_cents: -5 }]) {
            assert.equal((await post(A, 'dues', dues(bad))).status, 400, JSON.stringify(bad));
        }
        assert.equal((await post(A, 'dues', dues({ player_ids: [pA, 999999] }))).status, 404);
        assert.equal((await fund()).dues.length, 0, 'nothing is left of a refused one');
        const r = await post(A, 'dues', dues({ player_ids: [pA, pB, pGuest] }));
        assert.equal(r.status, 200, JSON.stringify(r.json));
        duesId = r.json.data.id;
        const [n] = await notes(B);
        assert.equal(n.title, 'To pay: Yearly fee, $50.00');
        assert.match(n.body, /^By .*\. Cash to Alice$/);
        const [d] = (await fund(B)).dues;
        assert.deepEqual([d.people, d.paid, d.total_cents, d.charges, d.mine], [3, 0, 15000, null, { amount_cents: 5000, paid_on: null }]);
        assert.equal((await fund(V)).dues[0].mine, null);
        assert.deepEqual((await fund()).dues[0].charges.map(c => c.name), ['Alice', 'Bob', 'Guest']);
    });

    await check('someone can be added later, once, and pay another amount', async () => {
        const add = (s, body) => s.call('POST', `/api/fund/dues/${duesId}/people`, body);
        assert.equal((await add(B, { player_ids: [pV], amount_cents: 5000 })).status, 403);
        assert.equal((await add(A, { player_ids: [pV, pB], amount_cents: 3000 })).status, 200);
        assert.deepEqual([(await charge(pV)).amount_cents, (await charge(pB)).amount_cents], [3000, 5000]);
        assert.equal((await notes(V))[0].title, 'To pay: Yearly fee, $30.00');
        assert.equal((await notes(B)).length, 1);
        assert.equal((await A.call('PATCH', `/api/fund/charges/${(await charge(pV)).id}`, { amount_cents: 2500 })).status, 200);
        assert.deepEqual((await notes(V)).map(n => n.title), ['To pay: Yearly fee, $25.00'], 'the unread message is corrected');
        assert.equal((await A.call('PATCH', `/api/fund/charges/${(await charge(pV)).id}`, {})).status, 400);
    });

    await check('payments count in the balance; what is paid is fixed until it is undone', async () => {
        assert.equal((await pay(pB, day(0), B)).status, 403);
        assert.equal((await pay(pB, day(0), X)).status, 404);
        assert.equal((await pay(pB, 'today')).status, 400);
        const twice = await Promise.all([pay(pB, day(0)), pay(pB, day(-1))]);
        assert.deepEqual(twice.map(r => r.status), [200, 200]);
        await pay(pB, null);
        await pay(pB, day(0));
        await pay(pV, day(0));
        await pay(pGuest, day(-2));
        const f = await fund(B);
        assert.equal(f.balance_cents, 7450 + 5000 + 2500 + 5000);
        assert.deepEqual(f.transactions.map(t => [t.kind, t.amount_cents, t.people]), [['dues', 7500, 2], ['expense', 2550, undefined], ['dues', 5000, 1], ['income', 10000, undefined]]);
        assert.deepEqual([f.dues[0].paid, f.dues[0].paid_cents, f.dues[0].mine.paid_on], [3, 12500, day(0)]);
        const { id } = await charge(pB);
        assert.equal((await A.call('PATCH', `/api/fund/charges/${id}`, { amount_cents: 100 })).status, 409);
        assert.equal((await A.call('DELETE', `/api/fund/charges/${id}`)).status, 409);
        assert.equal((await A.call('DELETE', `/api/fund/dues/${duesId}`)).status, 409);
        assert.equal((await A.call('PATCH', `/api/fund/dues/${duesId}`, dues({ title: 'Fee 2027', due_date: null }))).status, 200);
        assert.equal((await fund()).dues[0].title, 'Fee 2027');
    });

    await check('reminders go to who has not paid, once a day', async () => {
        const remind = s => s.call('POST', `/api/fund/dues/${duesId}/remind`, {});
        await pay(pV, null);
        assert.equal((await remind(B)).status, 403);
        assert.equal((await remind(A)).json.data.told, 2); // Alice and Vera
        assert.equal((await remind(A)).json.data.told, 0);
        assert.equal((await notes(V))[0].title, 'Still to pay: Fee 2027, $25.00');
        assert.equal((await notes(B)).length, 1);
        await pay(pV, day(0));
    });

    await check('a deleted player\'s payment stays in the balance, and is theirs again when restored', async () => {
        const before = (await fund()).balance_cents;
        await A.q({ table: 'players', action: 'delete', filters: [{ column: 'player_id', op: 'eq', value: pGuest }] });
        let f = await fund();
        assert.equal(f.balance_cents, before);
        assert.deepEqual(f.dues[0].charges.find(c => c.player_id === null).name, 'Guest');
        const [item] = (await A.call('GET', `/api/teams/${team}/deleted`)).json.data;
        assert.equal((await A.call('POST', `/api/teams/${team}/deleted/${item.id}/restore`)).status, 200);
        assert.equal((await charge(pGuest)).paid_on, day(-2));
    });

    await check('taking someone off and deleting dues; raw access is refused', async () => {
        assert.equal((await B.call('DELETE', `/api/fund/charges/${(await charge(pA)).id}`)).status, 403);
        assert.equal((await A.call('DELETE', `/api/fund/charges/${(await charge(pA)).id}`)).status, 200);
        assert.equal((await fund()).dues[0].people, 3);
        const { id } = (await post(A, 'dues', dues({ player_ids: [pA] }))).json.data;
        assert.equal((await B.call('DELETE', `/api/fund/dues/${id}`)).status, 403);
        assert.equal((await A.call('DELETE', `/api/fund/dues/${id}`)).status, 200);
        assert.equal((await A.call('DELETE', `/api/fund/dues/${id}`)).status, 404);
        for (const table of ['fund_entries', 'fund_dues', 'fund_charges']) {
            assert.notEqual((await A.call('POST', '/api/query', { table, action: 'select', select: '*' })).status, 200);
        }
    });
}

main()
    .catch(err => { failures++; console.error(err); })
    .finally(() => {
        server?.kill();
        console.log(failures ? `\n${failures} check(s) failed` : '\nall fund checks passed');
        process.exit(failures ? 1 : 0);
    });
