// Weekly club sessions and sign-ups, end to end against a real API process.
// Uses its own database next to TEST_DATABASE_URL (same server, name + "_sessions"),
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
const dbName = `${url.pathname.slice(1)}_sessions`;
if (!/test|e2e/i.test(dbName)) { console.error('The test database name must contain "test"'); process.exit(1); }
url.pathname = `/${dbName}`;
const API = 'http://127.0.0.1:3931';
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

async function until(fn, ms = 8000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        const found = await fn();
        if (found) return found;
        await sleep(150);
    }
    throw new Error('timed out');
}

const day = n => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
const weekday = date => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;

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
        env: { ...process.env, DATABASE_URL: url.toString(), JWT_SECRET: 'z'.repeat(40), PORT: '3931', COOKIE_SECURE: 'false', LOG_LEVEL: process.env.T_LOG || 'fatal',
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
    let team, pA, pB, pV, pGuest, seriesId;
    const signup = async (s, name) => {
        const r = await s.call('POST', '/api/auth/signup', { email: `${name.toLowerCase()}@x.test`, password: 'secret1', full_name: name });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        return r.json.user.id;
    };
    const list = async (s = A) => (await s.call('GET', `/api/teams/${team}/sessions`)).json.data;
    const rsvp = (s, id, status, player_id) => s.call('PUT', `/api/sessions/${id}/rsvp`, { status, player_id });
    const notes = async (s, type) => (await s.call('GET', '/api/notifications?limit=50')).json.data.items.filter(n => n.type === type);
    const names = people => people.map(p => p.name);
    const form = change => ({ title: 'Club night', weekday: weekday(day(1)), start_time: '10:00', end_time: '12:00', location: 'Court 1', capacity: 1, notes: null, starts_on: day(0), ends_on: null, ...change });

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

    await check('only admins make weekly sessions, and the input is checked', async () => {
        const post = (s, body) => s.call('POST', `/api/teams/${team}/session-series`, body);
        assert.equal((await post(B, form())).status, 403);
        assert.equal((await post(X, form())).status, 404);
        for (const bad of [{ title: ' ' }, { weekday: 8 }, { start_time: '25:00' }, { end_time: '09:00' }, { capacity: 0 }, { starts_on: '2026-02-31' }, { ends_on: day(-3) }]) {
            assert.equal((await post(A, form(bad))).status, 400, JSON.stringify(bad));
        }
        const r = await post(A, form());
        assert.equal(r.status, 200, JSON.stringify(r.json));
        seriesId = r.json.data.id;
    });

    await check('dates are made four weeks ahead, once', async () => {
        const lists = await Promise.all([list(), list(B), list(V), list()]);
        for (const l of lists) assert.deepEqual(l.sessions.map(s => s.session_date), [day(1), day(8), day(15), day(22)]);
        assert.equal(lists[1].me.player_id, pB);
        assert.equal((await X.call('GET', `/api/teams/${team}/sessions`)).status, 404);
    });

    await check('people without an answer are asked; answering for others is for admins', async () => {
        const [asked] = await until(async () => { const n = await notes(B, 'session_ask'); return n.length && n; });
        assert.equal(asked.title, 'Are you coming? Club night');
        const { id } = (await list()).sessions[0];
        assert.equal((await rsvp(X, id, 'going')).status, 404);
        assert.equal((await rsvp(B, id, 'going', pGuest)).status, 403);
        assert.equal((await rsvp(B, id, 'maybe')).status, 400);
        assert.equal((await rsvp(A, id, 'going', 999999)).status, 404);
        assert.equal((await rsvp(A, 999999, 'going')).status, 404);
    });

    await check('one spot: later people wait, viewers included; the next in line gets a freed spot and is told', async () => {
        const { id } = (await list()).sessions[0];
        for (const [s, p] of [[A, undefined], [B, undefined], [V, undefined], [A, pGuest]]) assert.equal((await rsvp(s, id, 'going', p)).status, 200);
        assert.equal((await rsvp(A, id, 'going')).status, 200); // repeating keeps the place
        let s = (await list()).sessions[0];
        assert.deepEqual([names(s.going), names(s.waiting)], [['Alice'], ['Bob', 'Vera', 'Guest']]);
        assert.equal((await notes(B, 'session_change')).length, 0);
        await rsvp(A, id, 'not_going');
        s = (await list()).sessions[0];
        assert.deepEqual([names(s.going), names(s.waiting), names(s.not_going)], [['Bob'], ['Vera', 'Guest'], ['Alice']]);
        assert.equal((await notes(B, 'session_change'))[0].title, 'You have a spot: Club night');
        assert.equal((await notes(V, 'session_change')).length, 0);
        await rsvp(A, id, 'going'); // back at the end of the line
        assert.deepEqual(names((await list()).sessions[0].waiting), ['Vera', 'Guest', 'Alice']);
    });

    await check('reminder the day before goes to people with a spot who signed up earlier', async () => {
        await sleep(600);
        assert.equal((await notes(B, 'session_soon')).length, 0, 'signed up today');
        await db.query("update session_rsvps set joined_at = joined_at - interval '2 days'");
        const [n] = await until(async () => { const l = await notes(B, 'session_soon'); return l.length && l; });
        assert.equal(n.title, 'Tomorrow: Club night');
        await sleep(600);
        assert.equal((await notes(V, 'session_soon')).length, 0, 'still waiting');
        assert.equal((await notes(B, 'session_soon')).length, 1);
    });

    await check('two people taking the last spot at once: one gets it', async () => {
        const { id } = (await list()).sessions[1];
        await Promise.all([rsvp(B, id, 'going'), rsvp(V, id, 'going')]);
        const s = (await list()).sessions[1];
        assert.deepEqual([s.going.length, s.waiting.length], [1, 1]);
        await rsvp(B, id, null);
        await rsvp(V, id, null);
    });

    await check('cancelling one date tells people and stops answers; it can be held after all', async () => {
        const { id } = (await list()).sessions[0];
        assert.equal((await B.call('POST', `/api/sessions/${id}/cancel`, { cancelled: true })).status, 403);
        assert.equal((await A.call('POST', `/api/sessions/${id}/cancel`, { cancelled: true, reason: 'Snow' })).status, 200);
        const s = (await list(B)).sessions[0];
        assert.deepEqual([s.cancelled, s.cancel_reason], [true, 'Snow']);
        for (const p of [B, V]) {
            const n = (await notes(p, 'session_change'))[0];
            assert.match(n.title, /^Cancelled: Club night/);
            assert.equal(n.body, 'Snow');
        }
        assert.equal((await rsvp(B, id, 'not_going')).status, 409);
        await A.call('POST', `/api/sessions/${id}/cancel`, { cancelled: false });
        assert.equal((await list()).sessions[0].cancelled, false);
        assert.equal((await notes(B, 'session_change'))[0].title, 'Back on: Club night');
    });

    await check('changing the series moves the dates with their people; more spots help the waiting list', async () => {
        const patch = change => A.call('PATCH', `/api/session-series/${seriesId}`, form(change));
        assert.equal((await B.call('PATCH', `/api/session-series/${seriesId}`, form())).status, 403);
        const next = { weekday: weekday(day(3)), start_time: '18:00', end_time: '20:00', capacity: 2 };
        assert.equal((await patch(next)).status, 200);
        const l = await list();
        assert.deepEqual(l.sessions.map(s => s.session_date), [day(3), day(10), day(17), day(24)]);
        assert.deepEqual([l.sessions[0].start_time, names(l.sessions[0].going), names(l.sessions[0].waiting)], ['18:00', ['Bob', 'Vera'], ['Guest', 'Alice']]);
        assert.match((await notes(B, 'session_change'))[0].title, /^Changed: Club night/);
        assert.ok((await notes(V, 'session_change')).find(n => n.title === 'You have a spot: Club night'));

        // To an earlier weekday: the dates move on, never into the past
        await patch({ ...next, weekday: weekday(day(1)) });
        const dates = (await list()).sessions.map(s => s.session_date);
        assert.deepEqual(dates.slice(0, 3), [day(1), day(8), day(15)]);
        assert.deepEqual(names((await list()).sessions[1].going), ['Bob', 'Vera']);

        // A last date removes what is after it
        await patch({ ...next, weekday: weekday(day(1)), ends_on: day(2) });
        assert.deepEqual((await list()).sessions.map(s => s.session_date), [day(1)]);
        assert.equal((await notes(B, 'session_change'))[0].title, 'Dates removed: Club night');
    });

    await check('after the start only admins change the list; stopping keeps past sessions', async () => {
        const { id } = (await list()).sessions[0];
        await rsvp(B, id, 'going');
        await db.query("update club_sessions set session_date = $2, start_time = '00:00', end_time = '00:01' where id = $1", [id, day(0)]);
        const s = (await list(B)).sessions.find(x => x.id === id);
        assert.equal(s.started, true);
        assert.equal((await rsvp(B, id, 'not_going')).status, 409);
        assert.equal((await rsvp(A, id, 'going', pGuest)).status, 200);
        assert.equal((await A.call('POST', `/api/sessions/${id}/cancel`, { cancelled: true })).status, 409);

        await A.call('PATCH', `/api/session-series/${seriesId}`, form());
        assert.equal((await A.call('DELETE', `/api/session-series/${seriesId}`)).status, 200);
        const l = await list();
        assert.deepEqual([l.series.length, l.sessions.map(x => x.id)], [0, [id]]);
        assert.equal((await A.call('DELETE', `/api/session-series/${seriesId}`)).status, 404);
    });

    await check('attendance: from the day itself, by admins; walk-ins are added; a changed answer clears it', async () => {
        const { id } = (await list()).sessions[0];
        const mark = (s, player_ids, present = true) => s.call('PUT', `/api/sessions/${id}/attendance`, { player_ids, present });
        await db.query('update club_sessions set session_date = $2 where id = $1', [id, day(1)]);
        assert.equal((await list()).sessions[0].check_in, false);
        assert.equal((await mark(A, [pB])).status, 409);
        assert.equal((await A.call('POST', `/api/sessions/${id}/rounds`, { round_no: 1, courts: 1, format: 'doubles', mode: 'balanced' })).status, 409);
        await db.query('update club_sessions set session_date = $2 where id = $1', [id, day(0)]);
        // Everyone for themselves, viewers included
        for (const [s, p] of [[B, pB], [V, pV]]) {
            assert.equal((await mark(s, [p])).status, 200);
            assert.ok((await list()).sessions[0].present.includes(p));
            assert.equal((await mark(s, [p], false)).status, 200);
            assert.ok(!(await list()).sessions[0].present.includes(p));
        }
        assert.equal((await mark(B, [pV])).status, 403);
        assert.equal((await mark(B, [pB, pV])).status, 403);
        await db.query('update players set user_id = null where player_id = $1', [pV]);
        assert.equal((await mark(V, [pV])).json.code, 'no_player');
        await db.query('update players set user_id = (select user_id from team_members where team_id = $1 and role = $2) where player_id = $3', [team, 'viewer', pV]);
        assert.equal((await mark(X, [pB])).status, 404);
        for (const bad of [[], [pB, pB], ['1'], 'x']) assert.equal((await mark(A, bad)).status, 400);
        assert.equal((await mark(A, [999999])).status, 404);

        await rsvp(A, id, null, pV);
        await rsvp(A, id, 'not_going', pA);
        const spots = names((await list()).sessions[0].going);
        assert.equal((await mark(A, [pB, pV, pA])).status, 200);
        let s = (await list(B)).sessions[0];
        assert.deepEqual([s.check_in, [...s.present].sort()], [true, [pA, pB, pV].sort()]);
        assert.deepEqual(names(s.going).slice(0, spots.length), spots, 'nobody loses a spot to a walk-in');
        await mark(A, [pV], false);
        await rsvp(A, id, 'not_going', pA);
        s = (await list()).sessions[0];
        assert.deepEqual(s.present, [pB]);
    });

    await check('pairs: rounds follow each other, rests go round, people can be swapped', async () => {
        const { id } = (await list()).sessions[0];
        const make = (s, body) => s.call('POST', `/api/sessions/${id}/rounds`, { courts: 1, format: 'doubles', mode: 'balanced', ...body });
        const rounds = async () => (await list(B)).sessions[0].rounds;
        assert.equal((await make(A, { round_no: 1 })).status, 409, 'one player is not enough');
        const extra = (await db.query("insert into players (full_name, team_id) values ('Dan', $1), ('Eve', $1) returning player_id", [team])).rows.map(r => Number(r.player_id));
        const all = [pA, pB, pV, pGuest, ...extra];
        await A.call('PUT', `/api/sessions/${id}/attendance`, { player_ids: all, present: true });
        assert.equal((await make(B, { round_no: 1 })).status, 403);
        for (const bad of [{ courts: 0 }, { courts: 21 }, { format: 'triples' }, { mode: 'x' }, { round_no: 0 }]) assert.equal((await make(A, { round_no: 1, ...bad })).status, 400);
        assert.equal((await make(A, { round_no: 2 })).status, 409);

        // Two taps at once make one round
        const twice = await Promise.all([make(A, { round_no: 1 }), make(A, { round_no: 1 })]);
        assert.deepEqual(twice.map(r => r.status).sort(), [200, 409]);
        await make(A, { round_no: 2 });
        await make(A, { round_no: 3 });
        let r = await rounds();
        const ids = people => people.map(p => p.player_id);
        const inRound = x => [...x.games.flatMap(g => [...ids(g.a), ...ids(g.b)]), ...ids(x.resting)].sort((a, b) => a - b);
        for (const x of r) assert.deepEqual(inRound(x), [...all].sort((a, b) => a - b));
        assert.equal(new Set(r.flatMap(x => ids(x.resting))).size, 6, 'everyone rested once in three rounds');

        // The last round again, and only the last one can go
        assert.equal((await make(A, { round_no: 1, replace: true })).status, 409);
        assert.equal((await make(A, { round_no: 3, replace: true, courts: 2 })).status, 200);
        r = await rounds();
        assert.deepEqual([r.length, r[2].games.map(g => g.a.length), r[2].resting.length], [3, [2, 1], 0]);
        const del = no => A.call('DELETE', `/api/sessions/${id}/rounds/${no}`);
        assert.equal((await del(1)).status, 409);
        assert.equal((await del(3)).status, 200);
        assert.equal((await del(2)).status, 200);

        const swap = (s, x, y) => s.call('POST', `/api/sessions/${id}/rounds/1/swap`, { player_ids: [x, y] });
        const [game, rest] = [r[0].games[0], ids(r[0].resting)];
        assert.equal((await swap(B, game.a[0].player_id, rest[0])).status, 403);
        assert.equal((await swap(A, rest[0], rest[1])).status, 400);
        assert.equal((await swap(A, game.a[0].player_id, rest[0])).status, 200);
        assert.equal((await swap(A, game.a[1].player_id, game.b[0].player_id)).status, 200);
        r = await rounds();
        assert.deepEqual(ids(r[0].games[0].a), [rest[0], game.b[0].player_id]);
        assert.deepEqual(ids(r[0].games[0].b), [game.a[1].player_id, game.b[1].player_id]);
        assert.deepEqual(ids(r[0].resting).sort(), [game.a[0].player_id, rest[1]].sort());
    });

    await check('a match of that day with the same sides is the result of the game', async () => {
        const s = (await list()).sessions[0];
        const [g] = s.rounds[0].games;
        assert.equal(g.result, null);
        // Entered from the other side
        const side = (people, side) => people.map((p, i) => ({ player_id: p.player_id, display_name: p.name, side, role: `p${i}` }));
        const saved = await A.call('POST', '/api/matches', {
            match: { team_id: team, match_date: s.session_date, format: 'doubles', status: 'completed', final_result: 'win', score_line: '6-4 7-6(5)' },
            players: [...side(g.b, 'A'), ...side(g.a, 'B')],
        });
        assert.equal(saved.status, 200, JSON.stringify(saved.json));
        assert.deepEqual((await list(V)).sessions[0].rounds[0].games[0].result, { match_id: saved.json.data.match_id, winner: 'b', score: '4-6 6-7(5)' });
    });

    await check('past sessions keep attendance and pairs', async () => {
        const { id } = (await list()).sessions[0];
        await db.query('update club_sessions set session_date = $2 where id = $1', [id, day(-2)]);
        const { sessions } = (await B.call('GET', `/api/teams/${team}/sessions?past=1`)).json.data;
        assert.deepEqual([sessions.map(s => s.id), sessions[0].present.length, sessions[0].rounds.length], [[id], 6, 1]);
        assert.equal((await A.call('PUT', `/api/sessions/${id}/attendance`, { player_ids: [pA], present: false })).status, 200);
        assert.equal((await B.call('PUT', `/api/sessions/${id}/attendance`, { player_ids: [pB], present: false })).status, 409, 'only admins correct a past day');
        assert.equal((await X.call('GET', `/api/teams/${team}/sessions?past=1`)).status, 404);
    });

    await check('someone without a player is told to choose one; raw access is refused', async () => {
        const id = (await A.call('POST', `/api/teams/${team}/session-series`, form({ capacity: null }))).json.data.id;
        const s = (await list()).sessions.find(x => x.series_id === id);
        await db.query('update players set user_id = null where player_id = $1', [pV]);
        const r = await rsvp(V, s.id, 'going');
        assert.deepEqual([r.status, r.json.code], [409, 'no_player']);
        assert.equal((await list(V)).me, null);
        assert.notEqual((await A.call('POST', '/api/query', { table: 'session_rsvps', action: 'select', select: '*' })).status, 200);
        assert.ok(pA);
    });
}

main()
    .catch(err => { failures++; console.error(err); })
    .finally(() => {
        server?.kill();
        console.log(failures ? `\n${failures} check(s) failed` : '\nall session checks passed');
        process.exit(failures ? 1 : 0);
    });
