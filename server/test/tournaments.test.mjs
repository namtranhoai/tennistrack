// Running a tournament (registration, draws, results, publishing), end to end against a real API process.
// Uses its own database next to TEST_DATABASE_URL (same server, name + "_tournaments"),
// which it drops and creates, and a stand-in for Resend: no real email is sent.
//   TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/tennistrack_test npm test
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import http from 'node:http';
import assert from 'node:assert/strict';
import pgPkg from 'pg';

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.TEST_DATABASE_URL;
if (!base) { console.error('Set TEST_DATABASE_URL'); process.exit(1); }
const u = new URL(base);
const dbName = `${u.pathname.slice(1)}_tournaments`;
if (!/test|e2e/i.test(dbName)) { console.error('The test database name must contain "test"'); process.exit(1); }
const url = new URL(base); url.pathname = `/${dbName}`;
const API = 'http://127.0.0.1:3921';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
let server;

const sent = [];
let resendDown = false;
const fakeResend = http.createServer((req, res) => {
    let data = '';
    req.on('data', c => (data += c));
    req.on('end', () => {
        if (resendDown) { res.writeHead(500); return res.end('{"message":"down"}'); }
        sent.push({ idem: req.headers['idempotency-key'] ?? null, body: JSON.parse(data || '{}') });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"id":"x"}');
    });
});

function session(ip = '10.0.0.1') {
    const jar = new Map();
    const call = async (method, p, body, raw) => {
        const res = await fetch(API + p, {
            method,
            headers: { ...(body ? { 'content-type': 'application/json' } : {}), 'x-forwarded-for': ip, ...(raw?.headers ?? {}), cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') },
            body: raw?.body ?? (body ? JSON.stringify(body) : undefined),
            redirect: 'manual',
        });
        for (const set of res.headers.getSetCookie()) {
            const [pair] = set.split(';');
            const i = pair.indexOf('=');
            jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
        }
        const textBody = await res.text();
        let json = null;
        try { json = JSON.parse(textBody); } catch {}
        return { status: res.status, json, text: textBody, headers: res.headers };
    };
    return { call, q: b => call('POST', '/api/query', b) };
}

async function check(name, fn) {
    try { await fn(); console.log('ok  ', name); }
    catch (e) { failures++; console.log('FAIL', name, '\n     ', e.message); }
}

async function until(fn, ms = 8000) {
    const end = Date.now() + ms;
    let last;
    while (Date.now() < end) {
        try { last = await fn(); if (last) return last; } catch (e) { last = e; }
        await sleep(150);
    }
    throw new Error(`timed out${last instanceof Error ? `: ${last.message}` : ''}`);
}

const utcDate = (d = new Date()) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return utcDate(d); };

async function main() {
    const admin = new pgPkg.Client({ connectionString: base });
    await admin.connect();
    await admin.query(`drop database if exists "${dbName}"`);
    await admin.query(`create database "${dbName}"`);
    await admin.end();
    const c = new pgPkg.Client({ connectionString: url.toString() });
    await c.connect();
    const schema = fs.readFileSync(`${SERVER}/db/schema.sql`, 'utf8');
    await c.query(schema);
    await c.query(schema);

    await new Promise(r => fakeResend.listen(3922, '127.0.0.1', r));
    server = spawn(process.execPath, [`${SERVER}/node_modules/tsx/dist/cli.mjs`, `${SERVER}/src/index.ts`], {
        env: { ...process.env, DATABASE_URL: url.toString(), JWT_SECRET: 'y'.repeat(40), PORT: '3921', COOKIE_SECURE: 'false', LOG_LEVEL: process.env.T_LOG || 'fatal',
            UPLOAD_DIR: path.join(SERVER, 'test', '.uploads'), RESEND_API_KEY: 're_test', MAIL_FROM: 'TennisTrack <no-reply@x.test>',
            RESEND_API_URL: 'http://127.0.0.1:3922', APP_URL: 'http://app.test', NOTIFY_TICK_MS: '250', NOTIFY_MATCH_DELAY_SECONDS: '0',
            NOTIFY_TIMEZONE: 'UTC', NOTIFY_RETRY_SECONDS: '1', NOTIFY_REMINDER_HOUR: '0', DIGEST_HOUR: '0', DIGEST_GRACE_DAYS: '400', MAIL_MIN_INTERVAL_MS: '0' },
        stdio: ['ignore', 'inherit', 'inherit'],
    });
    for (let i = 0; i < 60; i++) {
        try { if ((await fetch(`${API}/api/health`)).ok) break; } catch {}
        await sleep(500);
    }
    try { await run(c); } finally { await c.end(); }
}

async function run(db) {
    const A = session(); // admin
    const V = session(); // viewer of the same team
    const X = session(); // editor of another team
    let teamId, otherTeam, tid, token, singles, doubles, playerId, viewerId;
    let ipN = 0;
    const visitor = () => session(`10.1.${Math.floor(++ipN / 200)}.${(ipN % 200) + 1}`);
    const ok = r => { assert.equal(r.status, 200, r.text); return r.json.data; };
    const sel = async (table, filters, select = '*') => ok(await A.q({ table, action: 'select', select, filters: Object.entries(filters).map(([column, value]) => ({ column, op: 'eq', value })) }));
    const entry = async id => (await sel('tournament_pairs', { id }))[0];
    const match = async id => (await sel('matches', { match_id: id }, '*, match_players(*), sets(*)'))[0];
    const reg = (s, body, tok = token) => s.call('POST', `/api/public/tournaments/${tok}/register`, body);
    const T = (method, path, body, s = A) => s.call(method, `/api/tournaments/${tid}${path}`, body);
    const status = async () => (await sel('tournaments', { id: tid }))[0].status;
    const mkEvent = async values => ok(await A.q({ table: 'tournament_events', action: 'insert', values: { tournament_id: tid, ...values }, returning: true, single: 'one' })).id;
    const result = (id, winner, sets = [{ a: 6, b: 3 }], extra = {}, s = A) => T('PUT', `/matches/${id}/result`, { winner, sets, ...extra }, s);

    await check('setup: two teams, a viewer, a tournament with two events', async () => {
        for (const [s, email, name] of [[A, 'ann@x.test', 'Ann Admin'], [V, 'vic@x.test', 'Vic Viewer'], [X, 'xan@x.test', 'Xan Other']]) {
            assert.equal((await s.call('POST', '/api/auth/signup', { email, password: 'secret1', full_name: name })).status, 200);
        }
        const id = async s => (await s.call('GET', '/api/auth/me')).json.user.id;
        const aId = await id(A), xId = await id(X);
        viewerId = await id(V);
        const team = async (s, uid, name) => {
            const t = ok(await s.q({ table: 'teams', action: 'insert', values: { name, created_by: uid }, returning: true, single: 'one' })).id;
            ok(await s.q({ table: 'team_members', action: 'insert', values: { team_id: t, user_id: uid, role: 'admin', status: 'approved' } }));
            return t;
        };
        teamId = await team(A, aId, 'Club'); otherTeam = await team(X, xId, 'Rivals');
        await db.query("insert into team_members (team_id, user_id, role, status) values ($1, $2, 'viewer', 'approved')", [teamId, viewerId]);
        playerId = ok(await A.q({ table: 'players', action: 'insert', values: { full_name: 'Vic Viewer', team_id: teamId }, returning: true, single: 'one' })).player_id;
        await db.query('update players set user_id = $1 where player_id = $2', [viewerId, playerId]);
        token = crypto.randomUUID();
        tid = ok(await A.q({ table: 'tournaments', action: 'insert', values: { team_id: teamId, name: 'Open', event_date: '2027-01-10', public_token: token }, returning: true, single: 'one' })).id;
        singles = await mkEvent({ name: 'Singles', format: 'singles', draw_type: 'knockout', max_entries: 4 });
        doubles = await mkEvent({ name: 'Doubles', format: 'doubles', position: 2, draw_type: 'round_robin' });
    });

    // ----- Registration -----
    await check('registration is closed until opened, and after the deadline', async () => {
        assert.match((await reg(visitor(), { event_id: singles, player1: { name: 'Early Bird' }, phone: '1' })).json.message, /closed/);
        ok(await A.q({ table: 'tournaments', action: 'update', values: { registration_open: true, registration_deadline: '2020-01-01T00:00:00Z' }, filters: [{ column: 'id', op: 'eq', value: tid }] }));
        assert.match((await reg(visitor(), { event_id: singles, player1: { name: 'Late Bird' }, phone: '1' })).json.message, /deadline/);
        ok(await A.q({ table: 'tournaments', action: 'update', values: { registration_deadline: null }, filters: [{ column: 'id', op: 'eq', value: tid }] }));
        assert.equal((await reg(visitor(), { event_id: singles, player1: { name: 'No Link' }, phone: '1' }, crypto.randomUUID())).status, 404);
    });

    let first;
    await check('a visitor registers; organiser is notified; email with a private link', async () => {
        first = ok(await reg(visitor(), { event_id: singles, player1: { name: '  Player   One ' }, email: 'one@x.test', phone: '0909 111' }));
        assert.equal(first.status, 'confirmed');
        assert.equal((await entry(first.pair_id)).player1_name, 'Player One');
        const mail = await until(() => sent.find(m => m.body.to[0] === 'one@x.test'));
        assert.match(mail.body.subject, /You're in: Open/);
        assert.ok(mail.body.html.includes(`http://app.test/entry/${first.manage_token}`));
        await until(async () => ok(await A.call('GET', '/api/notifications?limit=50')).items.find(i => i.type === 'tournament_entry' && /Player One/.test(i.title)));
    });
    await check('bad registrations are refused', async () => {
        const bad = async (body, re) => { const r = await reg(visitor(), body); assert.ok(r.status >= 400 && r.status < 500, r.text); assert.match(r.json.message, re); };
        await bad({ event_id: singles, player1: { name: 'player one' }, phone: '1' }, /already entered/);
        await bad({ event_id: singles, player1: { name: 'No Contact' } }, /phone number or an email/);
        await bad({ event_id: singles, player1: { name: '' }, phone: '1' }, /your name/);
        await bad({ event_id: singles, player1: { name: 'Bad Mail' }, email: 'nope' }, /email/);
        await bad({ event_id: singles, player1: { name: 'Bot' }, phone: '1', website: 'http://spam' }, /Could not/);
        await bad({ event_id: 999999, player1: { name: 'Lost' }, phone: '1' }, /not found/);
        await bad({ event_id: doubles, player1: { name: 'Same Name' }, player2: { name: 'same name' }, phone: '1' }, /two different/);
        await bad({ event_id: singles, player1: { name: 'x'.repeat(81) }, phone: '1' }, /too long/);
    });
    await check('a visitor cannot attach themselves to a team player', async () => {
        const r = ok(await reg(visitor(), { event_id: doubles, player1: { id: playerId, name: 'Impostor' }, player2: { id: playerId, name: 'Friend' }, phone: '1' }));
        const e = await entry(r.pair_id);
        assert.deepEqual([e.player1_id, e.player1_name, e.player2_id], [null, 'Impostor', null]);
        ok(await T('PATCH', `/entries/${r.pair_id}`, { status: 'declined' }));
    });
    await check('ten people race for the last three places: never over capacity', async () => {
        const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => reg(visitor(), { event_id: singles, player1: { name: `Racer ${i}` }, phone: '1' })));
        const st = rs.map(r => ok(r).status);
        assert.equal(st.filter(s => s === 'confirmed').length, 3);
        assert.equal(st.filter(s => s === 'waitlist').length, 7);
    });
    await check('private link: see status, withdraw; first on the waiting list moves up', async () => {
        const anon = visitor();
        const e = ok(await anon.call('GET', `/api/public/entries/${first.manage_token}`));
        assert.equal(e.status, 'confirmed'); assert.equal(e.tournament.name, 'Open');
        assert.equal(JSON.stringify(e).includes('0909'), false);
        const waiting = (await db.query("select id from tournament_pairs where event_id = $1 and status = 'waitlist' order by created_at, id", [singles])).rows.map(r => Number(r.id));
        ok(await anon.call('POST', `/api/public/entries/${first.manage_token}/withdraw`, {}));
        assert.equal((await entry(first.pair_id)).status, 'withdrawn');
        assert.equal((await entry(waiting[0])).status, 'confirmed');
        assert.equal((await entry(waiting[1])).status, 'waitlist');
        assert.equal((await anon.call('GET', `/api/public/entries/${crypto.randomUUID()}`)).status, 404);
    });
    await check('a viewer registers as their own player; manual approval', async () => {
        ok(await A.q({ table: 'tournaments', action: 'update', values: { registration_mode: 'manual' }, filters: [{ column: 'id', op: 'eq', value: tid }] }));
        const r = ok(await T('POST', '/register', { event_id: doubles, player1: { name: 'Ignored' }, player2: { name: 'Pat Partner' } }, V));
        assert.equal(r.status, 'pending');
        assert.equal((await entry(r.pair_id)).player1_id, playerId);
        const mine = ok(await T('GET', '/my-entries', undefined, V));
        assert.deepEqual(mine.map(m => [m.pair_id, m.status, m.manage_token]), [[r.pair_id, 'pending', r.manage_token]]);
        ok(await T('PATCH', `/entries/${r.pair_id}`, { status: 'confirmed', paid: true, checked_in: true }));
        const e = await entry(r.pair_id);
        assert.equal(e.status, 'confirmed'); assert.equal(e.paid, true); assert.ok(e.checked_in_at);
        await until(async () => ok(await V.call('GET', '/api/notifications?limit=50')).items.find(i => i.type === 'tournament_status' && /confirmed/.test(i.title)));
    });
    await check('two people without partners become a pair', async () => {
        const a = ok(await reg(visitor(), { event_id: doubles, player1: { name: 'Solo A' }, phone: '111' }));
        const b = ok(await reg(visitor(), { event_id: doubles, player1: { name: 'Solo B' }, phone: '222' }));
        assert.equal(a.status, 'pending');
        assert.match((await T('PATCH', `/entries/${a.pair_id}`, { status: 'confirmed' })).json.message, /partner/);
        ok(await T('POST', `/entries/${a.pair_id}/merge`, { other_id: b.pair_id }));
        const e = await entry(a.pair_id);
        assert.deepEqual([e.player1_name, e.player2_name, e.status], ['Solo A', 'Solo B', 'confirmed']);
        assert.equal(await entry(b.pair_id), undefined);
        assert.match(ok(await T('GET', '/contacts')).find(c => c.pair_id === a.pair_id).note, /222/);
    });

    // ----- Access -----
    await check('viewers and other teams cannot run the tournament or read contacts', async () => {
        for (const [m, p, b] of [['GET', '/contacts'], ['POST', '/entries', { event_id: singles, player1: { name: 'Zed Zed' } }], ['PATCH', `/entries/${first.pair_id}`, { paid: true }],
            ['PUT', `/events/${singles}/draw`, { entries: [], matches: [] }], ['DELETE', `/events/${singles}/draw`], ['PUT', '/schedule', { items: [] }], ['POST', '/publish', { results: [] }]]) {
            assert.equal((await T(m, p, b, V)).status, 403, `${m} ${p} as viewer`);
            assert.equal((await T(m, p, b, X)).status, 404, `${m} ${p} as another team`);
            assert.equal((await T(m, p, b, session())).status, 401, `${m} ${p} signed out`);
        }
        assert.equal((await A.q({ table: 'tournament_entry_contacts', action: 'select' })).status, 400);
        assert.equal((await X.q({ table: 'tournament_events', action: 'select', filters: [{ column: 'tournament_id', op: 'eq', value: tid }] })).json.data.length, 0);
        // Another team cannot slip its own match or entry into this tournament
        const m = await X.q({ table: 'matches', action: 'insert', values: { team_id: otherTeam, tournament_id: tid, match_date: '2027-01-10' } });
        assert.notEqual(m.status, 200);
        assert.equal((await X.q({ table: 'tournament_pairs', action: 'insert', values: { tournament_id: tid, event_id: singles, player1_name: 'Spy' } })).status, 403);
    });
    await check('public page data has no contacts, no pending or declined entries', async () => {
        const waiting = ok(await reg(visitor(), { event_id: doubles, player1: { name: 'Hidden Pending' }, phone: '0909 999', email: 'hid@x.test' }));
        const r = await visitor().call('POST', '/api/rpc/get_public_tournament', { p_token: token });
        assert.equal(r.json.data.events.length, 2);
        for (const secret of ['0909', 'hid@x.test', 'Hidden Pending', 'Impostor', waiting.manage_token, first.manage_token, 'Player One']) assert.equal(r.text.includes(secret), false, secret);
        assert.ok(r.text.includes('Solo A'));
        ok(await T('PATCH', `/entries/${waiting.pair_id}`, { status: 'declined' }));
    });

    // ----- Knockout -----
    let P, sf1, sf2, final, third;
    const koDraw = p => ({
        entries: p.map((pair_id, i) => ({ pair_id, seed: i + 1 })),
        matches: [
            { key: 's1', stage: 'knockout', round_no: 1, bracket_round: 1, bracket_pos: 1, a: p[0], b: p[3], next: { key: 'f', slot: 'A' }, loser_next: { key: 't', slot: 'A' } },
            { key: 's2', stage: 'knockout', round_no: 1, bracket_round: 1, bracket_pos: 2, a: p[1], b: p[2], next: { key: 'f', slot: 'B' }, loser_next: { key: 't', slot: 'B' } },
            { key: 't', stage: 'third_place', round_no: 2, bracket_round: 2, bracket_pos: 2 },
            { key: 'f', stage: 'knockout', round_no: 2, bracket_round: 2, bracket_pos: 1 },
        ],
    });
    await check('draw: stale or foreign entries are refused, a good one is saved', async () => {
        P = (await db.query("select id from tournament_pairs where event_id = $1 and status = 'confirmed' order by seed", [singles])).rows.map(r => Number(r.id));
        assert.equal(P.length, 4);
        assert.equal((await T('PUT', `/events/${singles}/draw`, { ...koDraw(P), entries: koDraw(P).entries.slice(1) })).status, 409);
        assert.equal((await T('PUT', `/events/${singles}/draw`, koDraw([...P.slice(0, 3), first.pair_id]))).status, 409);
        ok(await T('PUT', `/events/${singles}/draw`, koDraw(P)));
        const ms = await sel('matches', { event_id: singles });
        assert.equal(ms.length, 4);
        [sf1, sf2] = ms.filter(m => m.bracket_round === 1).sort((a, b) => a.bracket_pos - b.bracket_pos).map(m => m.match_id);
        final = ms.find(m => m.stage === 'knockout' && m.bracket_round === 2).match_id;
        third = ms.find(m => m.stage === 'third_place').match_id;
        assert.equal((await match(sf1)).next_match_id, final);
        assert.match((await reg(visitor(), { event_id: singles, player1: { name: 'Too Late' }, phone: '1' })).json.message, /draw/);
        // Drawing again before play replaces the matches
        ok(await T('PUT', `/events/${singles}/draw`, koDraw(P)));
        const again = await sel('matches', { event_id: singles });
        assert.equal(again.length, 4);
        [sf1, sf2] = again.filter(m => m.bracket_round === 1).sort((a, b) => a.bracket_pos - b.bracket_pos).map(m => m.match_id);
        final = again.find(m => m.stage === 'knockout' && m.bracket_round === 2).match_id;
        third = again.find(m => m.stage === 'third_place').match_id;
    });
    await check('schedule: times, courts and match numbers follow the clock', async () => {
        ok(await T('PUT', '/schedule', { items: [
            { match_id: final, match_date: '2027-01-11', scheduled_time: '09:00', court: '1' }, { match_id: sf2, match_date: '2027-01-10', scheduled_time: '08:00', court: '1' },
            { match_id: sf1, match_date: '2027-01-10', scheduled_time: '08:00', court: '2' }, { match_id: third, match_date: '2027-01-11', scheduled_time: '08:00', court: '1' }] }));
        assert.deepEqual(await Promise.all([sf2, sf1, third, final].map(async id => (await match(id)).match_no)), [1, 2, 3, 4]);
        assert.equal((await T('PUT', '/schedule', { items: [{ match_id: final, scheduled_time: '25:00' }] })).status, 400);
    });
    await check('calling matches: one per court, players are told', async () => {
        const vicEntry = await entry(P[0]);
        await db.query('update match_players set player_id = $1 where match_id = $2 and side = $3', [playerId, sf1, 'A']);
        assert.equal(vicEntry.id, P[0]);
        assert.equal(await status(), 'scheduled');
        const both = await Promise.all([T('POST', `/matches/${sf1}/call`, { court: '1' }), T('POST', `/matches/${sf2}/call`, { court: '1' })]);
        assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
        ok(await T('POST', `/matches/${sf2}/call`, { court: '2' }).then(r => (r.status === 200 ? r : T('POST', `/matches/${sf2}/call`, { court: '3' }))));
        ok(await T('POST', `/matches/${sf1}/call`, { court: '4' }));
        assert.equal(await status(), 'in_progress');
        assert.match((await T('POST', `/matches/${final}/call`, { court: '5' })).json.message, /Both sides/);
        await until(async () => ok(await V.call('GET', '/api/notifications?limit=50')).items.find(i => i.type === 'match_called' && /court/.test(i.title)));
        ok(await T('POST', `/matches/${sf2}/call`, { court: null }));
        assert.equal((await match(sf2)).status, 'scheduled');
        assert.equal((await T('DELETE', `/events/${singles}/draw`)).status, 409);
    });
    await check('winners and losers move on, whoever saves the result', async () => {
        ok(await result(sf1, 'A', [{ a: 7, b: 6, tiebreak: '4' }]));
        const m = await match(sf1);
        assert.deepEqual([m.status, m.final_result, m.score_line, m.sets.length], ['completed', 'win', '7-6(4)', 1]);
        assert.equal((await match(final)).pair_a_id, P[0]);
        assert.equal((await match(third)).pair_a_id, P[3]);
        assert.equal((await match(final)).match_players.length, 1);
        // The other semi-final is saved the plain way (as the match page does)
        ok(await A.q({ table: 'matches', action: 'update', values: { status: 'completed', final_result: 'loss' }, filters: [{ column: 'match_id', op: 'eq', value: sf2 }] }));
        assert.equal((await match(final)).pair_b_id, P[2]);
        assert.equal((await match(third)).pair_b_id, P[1]);
    });
    await check('changing a result swaps the finalist; removing it empties the place', async () => {
        ok(await result(sf1, 'B', [{ a: 3, b: 6 }]));
        assert.equal((await match(final)).pair_a_id, P[3]);
        assert.equal((await match(third)).pair_a_id, P[0]);
        assert.deepEqual((await match(final)).match_players.filter(x => x.side === 'A').map(x => x.display_name), [(await entry(P[3])).player1_name]);
        ok(await T('DELETE', `/matches/${sf1}/result`));
        assert.equal((await match(final)).pair_a_id, null);
        assert.equal((await match(final)).match_players.length, 1);
        assert.match((await result(final, 'A')).json.message, /Both sides/);
        ok(await result(sf1, 'A'));
    });
    await check('a result cannot change once the next match was played', async () => {
        ok(await result(final, 'B', [{ a: 4, b: 2 }], { result_type: 'retired' }));
        const f = await match(final);
        assert.equal(f.score_line, '4-2 ret.'); assert.equal(f.result_type, 'retired');
        const r = await result(sf1, 'B', [{ a: 1, b: 6 }]);
        assert.equal(r.status, 400); assert.match(r.json.message, /already started or finished/);
        assert.equal((await match(sf1)).final_result, 'win');
        assert.equal((await T('DELETE', `/matches/${sf1}/result`)).status, 400);
        ok(await result(sf1, 'A', [{ a: 6, b: 0 }])); // same winner, corrected score
        assert.equal(await status(), 'in_progress');
        assert.equal((await result(third, 'A', [{ a: 6, b: 200 }])).status, 400);
        assert.equal((await result(third, 'A', [])).status, 400);
        assert.equal((await result(third, 'A', [{ a: 6, b: 1 }], {}, V)).status, 403);
    });
    await check('withdrawing after the draw gives a walkover', async () => {
        const r = ok(await T('PATCH', `/entries/${(await match(third)).pair_a_id}`, { status: 'withdrawn' }));
        assert.equal(r.walkovers, 1);
        const m = await match(third);
        assert.deepEqual([m.status, m.final_result, m.result_type, m.score_line], ['completed', 'loss', 'walkover', 'W/O']);
        // Singles is complete, but doubles has entries and no draw yet
        assert.equal(await status(), 'in_progress');
    });

    // ----- Groups into a bracket -----
    await check('group places are put into the bracket, and protected once played', async () => {
        const g = await mkEvent({ name: 'Groups', format: 'singles', draw_type: 'groups_knockout' });
        const p = [];
        for (const n of ['Ga', 'Gb', 'Gc', 'Gd']) p.push(ok(await T('POST', '/entries', { event_id: g, player1: { name: `${n} Player` } })).pair_id);
        ok(await T('PUT', `/events/${g}/draw`, {
            entries: p.map((pair_id, i) => ({ pair_id, seed: i + 1, group_no: i < 2 ? 1 : 2 })),
            matches: [
                { key: 'a', stage: 'group', group_no: 1, round_no: 1, a: p[0], b: p[1] }, { key: 'b', stage: 'group', group_no: 2, round_no: 1, a: p[2], b: p[3] },
                { key: 'f', stage: 'knockout', round_no: 2, bracket_round: 1, bracket_pos: 1, source_a: '1:1', source_b: '2:1' }],
        }));
        const f = (await sel('matches', { event_id: g })).find(m => m.stage === 'knockout').match_id;
        ok(await T('PUT', `/events/${g}/slots`, { slots: [{ match_id: f, slot: 'A', pair_id: p[0] }, { match_id: f, slot: 'B', pair_id: p[2] }] }));
        assert.equal((await match(f)).match_players.length, 2);
        assert.notEqual((await T('PUT', `/events/${g}/slots`, { slots: [{ match_id: f, slot: 'A', pair_id: P[0] }] })).status, 200);
        ok(await result(f, 'A'));
        assert.notEqual((await T('PUT', `/events/${g}/slots`, { slots: [{ match_id: f, slot: 'A', pair_id: p[1] }] })).status, 200);
        ok(await A.q({ table: 'tournament_events', action: 'delete', filters: [{ column: 'id', op: 'eq', value: g }] }));
        assert.equal((await sel('matches', { event_id: g })).length, 0);
    });

    // ----- Publishing -----
    await check('publishing results: public page, one notification, can be taken back', async () => {
        const f = await match(final);
        const pub = async () => (await visitor().call('POST', '/api/rpc/get_public_tournament', { p_token: token })).json.data;
        assert.equal((await T('POST', '/publish', { results: [{ event_id: singles, places: [{ place: 1, pair_id: 999999 }] }] })).status, 400);
        assert.equal((await pub()).tournament.results_published_at, null);
        const body = { results: [{ event_id: singles, places: [{ place: 1, pair_id: f.pair_b_id }, { place: 2, pair_id: f.pair_a_id }] }] };
        ok(await T('POST', '/publish', body));
        assert.deepEqual((await pub()).events.find(e => e.id === singles).results[0], { place: 1, pair_id: f.pair_b_id });
        const n = await until(async () => ok(await V.call('GET', '/api/notifications?limit=50')).items.find(i => i.type === 'tournament_results'));
        assert.match(n.body, /Singles: 🏆/);
        ok(await T('POST', '/publish', { results: null }));
        assert.equal((await pub()).events.find(e => e.id === singles).results, null);
        ok(await T('POST', '/publish', body));
        await sleep(500);
        assert.equal(ok(await V.call('GET', '/api/notifications?limit=50')).items.filter(i => i.type === 'tournament_results').length, 1);
    });
    await check('walkovers do not count in player statistics', async () => {
        const m = (await db.query("insert into matches (match_date, team_id, status, final_result, result_type) values ('2027-01-01', $1, 'completed', 'win', 'walkover') returning match_id", [teamId])).rows[0].match_id;
        await db.query("insert into match_players (match_id, player_id, display_name, side, role) values ($1, $2, 'Vic', 'A', 'player')", [m, playerId]);
        const before = ok(await A.call('GET', `/api/players/${playerId}/profile`)).summary.played;
        await db.query("update matches set result_type = 'normal' where match_id = $1", [m]);
        assert.equal(ok(await A.call('GET', `/api/players/${playerId}/profile`)).summary.played, before + 1);
    });
    await check('a played tournament can be deleted', async () => {
        ok(await A.q({ table: 'tournaments', action: 'delete', filters: [{ column: 'id', op: 'eq', value: tid }] }));
        assert.equal((await db.query('select count(*)::int n from matches where tournament_id is not null')).rows[0].n, 0);
        assert.equal((await db.query('select count(*)::int n from tournament_entry_contacts')).rows[0].n, 0);
    });
    await check('schema.sql upgrades old tournaments to one event', async () => {
        const id = (await db.query("insert into tournaments (team_id, name, event_date) values ($1, 'Old', '2026-12-01') returning id", [teamId])).rows[0].id;
        const p = (await db.query("insert into tournament_pairs (tournament_id, seed, player1_name) values ($1, 1, 'a'), ($1, 2, 'b') returning id", [id])).rows;
        await db.query("insert into matches (team_id, match_date, tournament_id, pair_a_id, pair_b_id) values ($1, '2026-12-01', $2, $3, $4)", [teamId, id, p[0].id, p[1].id]);
        await db.query(fs.readFileSync(`${SERVER}/db/schema.sql`, 'utf8'));
        const { rows } = await db.query('select e.id, m.event_id as m, p.event_id as p from tournament_events e join matches m on m.tournament_id = e.tournament_id join tournament_pairs p on p.tournament_id = e.tournament_id where e.tournament_id = $1', [id]);
        assert.equal(rows.length, 2);
        assert.ok(rows.every(r => r.id === r.m && r.id === r.p));
    });
}

main()
    .catch(err => { failures++; console.error(err); })
    .finally(async () => {
        server?.kill();
        fakeResend.close();
        console.log(failures ? `\n${failures} check(s) failed` : '\nall tournament checks passed');
        process.exit(failures ? 1 : 0);
    });
