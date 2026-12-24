// Notifications and summaries, end to end against a real API process.
// Uses its own database next to TEST_DATABASE_URL (same server, name + "_notify"),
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
const dbName = `${u.pathname.slice(1)}_notify`;
if (!/test|e2e/i.test(dbName)) { console.error('The test database name must contain "test"'); process.exit(1); }
const url = new URL(base); url.pathname = `/${dbName}`;
const API = 'http://127.0.0.1:3911';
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

function session() {
    const jar = new Map();
    const call = async (method, p, body, raw) => {
        const res = await fetch(API + p, {
            method,
            headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(raw?.headers ?? {}), cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') },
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

    await new Promise(r => fakeResend.listen(3912, '127.0.0.1', r));
    server = spawn(process.execPath, [`${SERVER}/node_modules/tsx/dist/cli.mjs`, `${SERVER}/src/index.ts`], {
        env: { ...process.env, DATABASE_URL: url.toString(), JWT_SECRET: 'y'.repeat(40), PORT: '3911', COOKIE_SECURE: 'false', LOG_LEVEL: process.env.T_LOG || 'fatal',
            UPLOAD_DIR: path.join(SERVER, 'test', '.uploads'), RESEND_API_KEY: 're_test', MAIL_FROM: 'TennisTrack <no-reply@x.test>',
            RESEND_API_URL: 'http://127.0.0.1:3912', APP_URL: 'http://app.test', NOTIFY_TICK_MS: '250', NOTIFY_MATCH_DELAY_SECONDS: '0',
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
    const A = session(), B = session(), anon = session();
    let teamId, aId, bId, pA, pB, bMember;
    const notes = async (s) => (await s.call('GET', '/api/notifications?limit=50')).json.data;
    const mailTo = (to, re) => sent.filter(m => m.body.to[0] === to && re.test(m.body.subject));

    await check('setup: team, join request notifies the admin by app and email', async () => {
        await A.call('POST', '/api/auth/signup', { email: 'alice@x.test', password: 'secret1', full_name: 'Alice Nguyen' });
        aId = (await A.call('GET', '/api/auth/me')).json.user.id;
        teamId = (await A.q({ table: 'teams', action: 'insert', values: { name: 'Club', created_by: aId }, returning: true, single: 'one' })).json.data.id;
        await A.q({ table: 'team_members', action: 'insert', values: { team_id: teamId, user_id: aId, role: 'admin', status: 'approved' } });
        await B.call('POST', '/api/auth/signup', { email: 'bob@x.test', password: 'secret1', full_name: 'Bob Tran' });
        bId = (await B.call('GET', '/api/auth/me')).json.user.id;
        const r = await B.q({ table: 'team_members', action: 'insert', values: { team_id: teamId, user_id: bId, role: 'member', status: 'pending' }, returning: true, single: 'one' });
        bMember = r.json.data.id;
        const n = await until(async () => (await notes(A)).items.find(i => i.type === 'join_request'));
        assert.match(n.title, /Bob Tran asked to join Club/);
        assert.equal(n.link, '/dashboard/team/admin');
        await until(() => mailTo('alice@x.test', /asked to join/).length === 1);
        const m = mailTo('alice@x.test', /asked to join/)[0];
        assert.ok(m.idem?.startsWith('notification-'), 'idempotency key');
        assert.match(m.body.headers['List-Unsubscribe'], /^<http:\/\/app\.test\/api\/notifications\/unsubscribe\?u=/);
        assert.equal(m.body.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
        assert.match(m.body.html, /Unsubscribe/);
    });

    await check('approving a request notifies the new member', async () => {
        const r = await A.call('PATCH', `/api/teams/${teamId}/members/${bMember}`, { status: 'approved' });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        const n = await until(async () => (await notes(B)).items.find(i => i.type === 'team_joined'));
        assert.equal(n.title, "You're in Club");
    });

    await check('players: link the accounts (the player page route)', async () => {
        pA = (await A.q({ table: 'players', action: 'insert', values: { full_name: 'Alice Nguyen', team_id: teamId }, returning: true, single: 'one' })).json.data.player_id;
        pB = (await A.q({ table: 'players', action: 'insert', values: { full_name: 'Bob Tran', team_id: teamId }, returning: true, single: 'one' })).json.data.player_id;
        assert.equal((await A.call('POST', `/api/players/${pA}/claim`)).status, 200);
        const r = await A.call('POST', `/api/players/${pB}/link`, { user_id: bId });
        assert.equal(r.status, 200, JSON.stringify(r.json));
    });

    async function addMatch(date, setsAB, status = 'completed') {
        const m = (await A.q({ table: 'matches', action: 'insert', values: { match_date: date, team_id: teamId, format: 'singles', status }, returning: true, single: 'one' })).json.data.match_id;
        await A.q({ table: 'match_players', action: 'insert', values: [
            { match_id: m, player_id: pA, display_name: 'Alice Nguyen', side: 'A', role: 'player' },
            { match_id: m, player_id: pB, display_name: 'Bob Tran', side: 'B', role: 'player' },
        ] });
        await A.q({ table: 'sets', action: 'insert', values: setsAB.map(([a, b], i) => ({ match_id: m, set_number: i + 1, games_side_a: a, games_side_b: b })) });
        return m;
    }

    let m1;
    await check('a saved result notifies both players from their own side', async () => {
        m1 = await addMatch(utcDate(), [[6, 3], [6, 4]]);
        const na = await until(async () => (await notes(A)).items.find(i => i.type === 'match_result'));
        const nb = await until(async () => (await notes(B)).items.find(i => i.type === 'match_result'));
        assert.equal(na.title, 'You won 6-3 6-4 vs Bob Tran');
        assert.equal(nb.title, 'You lost 3-6 4-6 vs Alice Nguyen');
        assert.equal(na.link, `/dashboard/matches/${m1}`);
        await until(() => mailTo('bob@x.test', /You lost/).length === 1);
    });

    await check('a match still being played does not notify; editing a result does not repeat it', async () => {
        await addMatch(utcDate(), [[2, 1]], 'in_progress');
        await A.q({ table: 'sets', action: 'update', values: { games_side_b: 5 }, filters: [{ column: 'match_id', op: 'eq', value: m1 }, { column: 'set_number', op: 'eq', value: 2 }] });
        await sleep(1200);
        const items = (await notes(A)).items.filter(i => i.type === 'match_result');
        assert.equal(items.length, 1, 'one per match');
        assert.equal(items[0].title, 'You won 6-3 6-5 vs Bob Tran', 'unread one updated');
        assert.equal(mailTo('alice@x.test', /You won/).length, 1, 'one email');
    });

    await check('Elo recalculation notifies ranking changes, merging unread ones', async () => {
        const winner = async final_result => {
            await A.q({ table: 'matches', action: 'update', values: { final_result }, filters: [{ column: 'match_id', op: 'eq', value: m1 }] });
            const r = await A.call('POST', '/api/rpc/recompute_team_ratings', { p_team_id: teamId });
            assert.equal(r.status, 200);
        };
        await winner('win'); // Alice
        const first = await until(async () => (await notes(B)).items.find(i => i.type === 'rank_change'));
        assert.equal(first.title, "You're #2 in the ranking");
        // Bob overtakes Alice while his note is unread: it is updated, not repeated.
        await winner('loss');
        await until(async () => (await notes(B)).items.find(i => i.type === 'rank_change' && i.title === "You're #1 in the ranking"));
        assert.equal((await notes(B)).items.filter(i => i.type === 'rank_change').length, 1, 'merged while unread');
        // Once read, the next change is a new note saying where he was.
        await B.call('POST', '/api/notifications/read', { all: true });
        await winner('win');
        const down = await until(async () => (await notes(B)).items.find(i => i.type === 'rank_change' && i.title === 'Down to #2 in the ranking'));
        assert.match(down.body, /You were #1/);
        const alice = (await notes(A)).items.filter(i => i.type === 'rank_change');
        assert.equal(alice.length, 1);
        assert.equal(alice[0].title, "You're #1 in the ranking");
    });

    await check('preferences: turning an email off keeps the in-app notification only', async () => {
        const p = (await B.call('GET', '/api/notifications/prefs')).json.data;
        const mr = p.types.find(t => t.type === 'match_result');
        assert.deepEqual([mr.in_app, mr.email], [true, true]);
        assert.ok(!p.types.find(t => t.type === 'join_request'), 'admin-only type hidden from members');
        assert.equal(p.players[0].full_name, 'Bob Tran');
        const r = await B.call('PATCH', '/api/notifications/prefs', { type: 'match_result', email: false });
        assert.equal(r.json.data.email, false);
        assert.equal((await B.call('PATCH', '/api/notifications/prefs', { type: 'digest_weekly', in_app: true })).status, 400);
        const before = mailTo('bob@x.test', /You (won|lost)/).length;
        await addMatch(utcDate(), [[1, 6], [2, 6]]);
        await until(async () => (await notes(B)).items.filter(i => i.type === 'match_result').length === 2);
        await until(() => mailTo('alice@x.test', /You lost 1-6/).length === 1);
        assert.equal(mailTo('bob@x.test', /You (won|lost)/).length, before, 'no email for Bob');
    });

    await check('unsubscribe link: GET asks, POST (also one-click form) turns the email off', async () => {
        const m = mailTo('alice@x.test', /You won/)[0];
        const link = m.body.headers['List-Unsubscribe'].slice(1, -1).replace('http://app.test', '');
        const page = await anon.call('GET', link);
        assert.equal(page.status, 200);
        assert.match(page.text, /<form method="post"/);
        let pref = (await A.call('GET', '/api/notifications/prefs')).json.data.types.find(t => t.type === 'match_result');
        assert.equal(pref.email, true, 'GET changes nothing');
        const bad = await anon.call('POST', link.replace(/s=[^&]+/, 's=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'));
        assert.equal(bad.status, 400);
        const other = await anon.call('POST', link.replace(`u=${aId}`, `u=${bId}`));
        assert.equal(other.status, 400, 'signature is per account');
        const ok = await anon.call('POST', link, null, { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
        assert.equal(ok.status, 200, ok.text);
        pref = (await A.call('GET', '/api/notifications/prefs')).json.data.types.find(t => t.type === 'match_result');
        assert.equal(pref.email, false);
        assert.equal(pref.in_app, true);
    });

    await check('unread count and mark as read', async () => {
        const d = await notes(B);
        assert.ok(d.unread >= 2, String(d.unread));
        let r = await B.call('POST', '/api/notifications/read', { ids: [d.items[0].id] });
        assert.equal(r.json.data.unread, d.unread - 1);
        r = await A.call('POST', '/api/notifications/read', { ids: [d.items[1].id] }); // someone else's: no effect
        assert.equal((await B.call('GET', '/api/notifications/unread-count')).json.data.unread, d.unread - 1);
        r = await B.call('POST', '/api/notifications/read', { all: true });
        assert.equal(r.json.data.unread, 0);
        assert.equal((await anon.call('GET', '/api/notifications')).status, 401);
    });

    await check('new tournament notifies the team (not its creator); reminder the day before to entered players', async () => {
        const tomorrow = addDays(utcDate(), 1);
        const t = (await A.q({ table: 'tournaments', action: 'insert', values: { team_id: teamId, name: 'Winter Cup', event_date: tomorrow, location: 'Court 5', format: 'singles', created_by: aId }, returning: true, single: 'one' })).json.data;
        await A.q({ table: 'tournament_pairs', action: 'insert', values: { tournament_id: t.id, seed: 1, player1_id: pB, player1_name: 'Bob Tran' } });
        const n = await until(async () => (await notes(B)).items.find(i => i.type === 'tournament_new'), 10000);
        assert.equal(n.title, 'New tournament: Winter Cup');
        const soon = await until(async () => (await notes(B)).items.find(i => i.type === 'tournament_soon'));
        assert.equal(soon.title, 'Tomorrow: Winter Cup');
        await sleep(500);
        const aItems = (await notes(A)).items;
        assert.ok(!aItems.find(i => i.type === 'tournament_new'), 'creator not notified');
        assert.ok(!aItems.find(i => i.type === 'tournament_soon'), 'Alice is not entered');
    });

    await check('weekly summary: sent once per person, with their matches; empty summaries are skipped', async () => {
        // A match in last week (Monday..Sunday before this week's Monday, UTC)
        const today = utcDate();
        const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() || 7);
        const lastMonday = addDays(today, 1 - weekday - 7);
        await addMatch(addDays(lastMonday, 2), [[7, 5], [6, 2]]);
        // Runs for last week were made (and skipped as empty) when the team was set up; start that week over.
        await db.query("delete from digest_runs where period = 'week'");
        await A.call('POST', '/api/rpc/recompute_team_ratings', { p_team_id: teamId });
        await until(() => mailTo('alice@x.test', /^Your week on court/).length >= 1, 12000);
        await sleep(1500);
        const weekly = mailTo('alice@x.test', /^Your week on court/);
        assert.equal(weekly.length, 1, 'only once');
        assert.equal(weekly[0].body.subject, 'Your week on court: 1 win, 0 losses');
        assert.match(weekly[0].body.html, /7-5 6-2/);
        assert.match(weekly[0].body.html, /Winter Cup/);
        assert.match(weekly[0].body.html, /YOU'RE IN|Coming up/);
        assert.equal(weekly[0].idem?.startsWith('digest-'), true);
        const { rows } = await db.query("select count(*)::int n from digest_runs where period = 'week'");
        assert.equal(rows[0].n, 2);
        // Monthly is off by default: no runs
        assert.equal((await db.query("select count(*)::int n from digest_runs where period = 'month'")).rows[0].n, 0);
    });

    await check('summary for someone who turned it off is not created; restart-safe (no second run)', async () => {
        await B.call('PATCH', '/api/notifications/prefs', { type: 'digest_yearly', email: false });
        await db.query("delete from digest_runs where user_id = $1 and period = 'year'", [bId]);
        await sleep(800);
        assert.equal((await db.query("select count(*)::int n from digest_runs where user_id = $1 and period = 'year'", [bId])).rows[0].n, 0);
        const r = await db.query("insert into digest_runs (user_id, period, period_key) select user_id, period, period_key from digest_runs where period = 'week' on conflict do nothing");
        assert.equal(r.rowCount, 0);
    });

    await check('failed email is retried with the same idempotency key', async () => {
        resendDown = true;
        await addMatch(utcDate(), [[6, 0], [6, 0]]);
        await sleep(1200);
        const { rows } = await db.query("select id, email_status, email_attempts from notifications where user_id = $1 and type = 'match_result' order by id desc limit 1", [aId]);
        // Alice unsubscribed match_result emails above, so check through a fresh type instead
        assert.equal(rows[0].email_status, 'none');
        await B.call('PATCH', '/api/notifications/prefs', { type: 'match_result', email: true });
        await addMatch(utcDate(), [[0, 6], [0, 6]]);
        const row = await until(async () => {
            const { rows: r } = await db.query("select id, email_status, email_attempts from notifications where user_id = $1 and type = 'match_result' order by id desc limit 1", [bId]);
            return r[0].email_attempts >= 1 && r[0].email_status === 'pending' ? r[0] : null;
        });
        resendDown = false;
        await until(async () => (await db.query('select email_status from notifications where id = $1', [row.id])).rows[0].email_status === 'sent');
        assert.equal(sent.filter(m => m.idem === `notification-${row.id}`).length, 1);
    });

    await check('the other side confirms or reports a result; an admin settles it; a correction asks again', async () => {
        const m = await addMatch(utcDate(), [[6, 0], [6, 1]]);
        const get = async s => (await s.call('GET', `/api/matches/${m}/confirmation`)).json.data;
        const say = (s, status, key, note) => s.call('POST', `/api/matches/${m}/confirmation`, { status, key, note });
        const listed = async s => (await s.call('GET', '/api/confirmations')).json.data.find(i => i.match_id === m);
        let c = await get(B);
        assert.deepEqual([c.state, c.can_answer], ['pending', true]);
        assert.equal((await get(A)).can_answer, false, 'not the person who entered it');
        assert.equal((await say(A, 'confirmed', c.key)).status, 403);
        assert.equal((await anon.call('GET', `/api/matches/${m}/confirmation`)).status, 401);
        assert.equal((await listed(B)).kind, 'confirm');
        assert.equal(await listed(A), undefined);
        const asked = await until(async () => (await notes(B)).items.find(i => i.link === `/dashboard/matches/${m}` && i.type === 'match_result'));
        assert.match(asked.body, /Is this right\?/);

        assert.equal((await say(B, 'disputed', 'old-key')).status, 409);
        let r = await say(B, 'disputed', c.key, 'It was 6-4 in the second set');
        assert.equal(r.json.data.state, 'disputed', JSON.stringify(r.json));
        const told = await until(async () => (await notes(A)).items.find(i => i.type === 'match_dispute'));
        assert.equal(told.title, 'Bob Tran says a result is wrong');
        assert.match(told.body, /Alice Nguyen vs Bob Tran 6-0 6-1.*\n“It was 6-4 in the second set”/);
        assert.equal((await listed(A)).kind, 'disputed');
        assert.equal((await get(B)).can_settle, false);

        // The admin keeps it
        assert.equal((await say(A, 'confirmed', c.key)).json.data.state, 'confirmed');
        await until(async () => (await notes(B)).items.find(i => i.type === 'match_dispute' && /kept it/.test(i.title)));
        assert.equal(await listed(A), undefined);

        // Correcting the score asks Bob again
        await A.q({ table: 'sets', action: 'update', values: { games_side_b: 4 }, filters: [{ column: 'match_id', op: 'eq', value: m }, { column: 'set_number', op: 'eq', value: 2 }] });
        c = await get(B);
        assert.deepEqual([c.state, c.answers.length], ['pending', 0]);
        await say(B, 'disputed', c.key);
        await A.q({ table: 'sets', action: 'update', values: { games_side_b: 3 }, filters: [{ column: 'match_id', op: 'eq', value: m }, { column: 'set_number', op: 'eq', value: 2 }] });
        await until(async () => (await notes(B)).items.find(i => i.title === 'Corrected: You lost 0-6 3-6 vs Alice Nguyen'));
        c = await get(B);
        assert.equal((await say(B, 'confirmed', c.key)).json.data.state, 'confirmed');
        assert.equal(await listed(B), undefined);
    });

    await check('nobody is asked about old matches', async () => {
        const old = await addMatch(addDays(utcDate(), -60), [[6, 0]]);
        const r = await B.call('GET', `/api/matches/${old}/confirmation`);
        assert.deepEqual([r.json.data.state, r.json.data.can_answer], ['none', false]);
        assert.equal((await B.call('POST', `/api/matches/${old}/confirmation`, { status: 'confirmed', key: r.json.data.key })).status, 403);
        assert.equal((await B.call('GET', '/api/matches/999999/confirmation')).status, 404);
    });

    await check('summary preview and test send for the signed-in user', async () => {
        const html = await A.call('GET', '/api/notifications/digest/preview?period=week');
        assert.equal(html.status, 200);
        assert.match(html.headers.get('content-type'), /text\/html/);
        assert.match(html.text, /Your matches/);
        const y = await A.call('GET', '/api/notifications/digest/preview?period=year&format=json');
        assert.match(y.json.data.subject, /^Your \d{4} on court$/);
        const t = await A.call('POST', '/api/notifications/digest/test', { period: 'month' });
        assert.equal(t.json.data.sent_to, 'alice@x.test');
        await until(() => mailTo('alice@x.test', /^\[Preview\]/).length === 1);
        assert.equal((await A.call('GET', '/api/notifications/digest/preview?period=decade')).status, 400);
    });
}

main()
    .catch(err => { failures++; console.error(err); })
    .finally(async () => {
        server?.kill();
        fakeResend.close();
        console.log(failures ? `\n${failures} check(s) failed` : '\nall notification checks passed');
        process.exit(failures ? 1 : 0);
    });
