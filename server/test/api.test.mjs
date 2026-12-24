// API end-to-end check. Needs an EMPTY throwaway database (it creates tables and test users):
//   TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/tennistrack_test npm test
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import pgPkg from 'pg';
import http from 'node:http';

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const url = process.env.TEST_DATABASE_URL;
if (!url) { console.error('Set TEST_DATABASE_URL to an empty test database'); process.exit(1); }
const API = 'http://127.0.0.1:3901';
let server;
let failures = 0;
// Stand-in for the Resend API: records the emails the server sends.
const sentMail = [];
const fakeResend = http.createServer((req, res) => {
    let data = '';
    req.on('data', c => (data += c));
    req.on('end', () => {
        sentMail.push({ path: req.url, auth: req.headers.authorization, body: JSON.parse(data || '{}') });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: 'test' }));
    });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
    const c = new pgPkg.Client({ connectionString: url });
    await c.connect();
    const { rows } = await c.query("select to_regclass('app_users') is not null as has");
    if (rows[0].has && (await c.query('select count(*)::int n from app_users')).rows[0].n > 0) {
        throw new Error('TEST_DATABASE_URL is not empty; use a throwaway database');
    }
    const schema = fs.readFileSync(`${SERVER}/db/schema.sql`, 'utf8');
    await c.query(schema);
    await c.query(schema); // idempotent
    await c.end();

    await new Promise(r => fakeResend.listen(3902, '127.0.0.1', r));
    server = spawn(process.execPath, [`${SERVER}/node_modules/tsx/dist/cli.mjs`, `${SERVER}/src/index.ts`], {
        env: { ...process.env, DATABASE_URL: url, JWT_SECRET: 'x'.repeat(40), PORT: '3901', COOKIE_SECURE: 'false', UPLOAD_DIR: path.join(SERVER, 'test', '.uploads'), LOG_LEVEL: 'warn',
            RESEND_API_KEY: 're_test_key', MAIL_FROM: 'TennisTrack <no-reply@x.test>', APP_URL: 'http://app.test', SYSTEM_ADMIN_EMAILS: 'old@x.test', RESEND_API_URL: 'http://127.0.0.1:3902', NOTIFY_WORKER: 'off' },
        stdio: ['ignore', 'inherit', 'inherit'],
    });
    for (let i = 0; i < 60; i++) {
        try { if ((await fetch(`${API}/api/health`)).ok) break; } catch {}
        await new Promise(r => setTimeout(r, 500));
    }
    await run();
}

// ip: pretend to come from another address (sign-ups and logins are limited per IP)
function session(ip) {
    const jar = new Map();
    const call = async (method, path, body) => {
        const res = await fetch(API + path, {
            method,
            headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(ip ? { 'x-forwarded-for': ip } : {}), cookie: cookieHeader() },
            body: body ? JSON.stringify(body) : undefined,
        });
        for (const set of res.headers.getSetCookie()) {
            const [pair, ...attrs] = set.split(';');
            const i = pair.indexOf('=');
            const name = pair.slice(0, i).trim(), value = pair.slice(i + 1).trim();
            if (!value || attrs.some(a => /max-age=0|expires=thu, 01 jan 1970/i.test(a.trim()))) jar.delete(name);
            else jar.set(name, value);
        }
        const json = await res.json().catch(() => null);
        return { status: res.status, json };
    };
    const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const q = body => call('POST', '/api/query', body);
    return { call, q, get cookie() { return cookieHeader(); } };
}

/** Writes a made-up rating history straight to the database (the API only computes real ones). */
async function setRatings(teamId, rows) {
    const c = new pgPkg.Client({ connectionString: url });
    await c.connect();
    await c.query('select replace_team_rating_history($1::uuid, $2::jsonb)', [teamId, JSON.stringify(rows)]);
    await c.end();
}

async function check(name, fn) {
    try { await fn(); console.log('ok  ', name); }
    catch (e) { failures++; console.log('FAIL', name, '\n     ', e.message); }
}

async function run() {
    const A = session(), B = session(), anon = session();
    let teamId, p1, p2, matchId, setId, mpA, tid, token, bMembership, newSession, sys, memberMatch;

    await check('signup + me', async () => {
        const r = await A.call('POST', '/api/auth/signup', { email: 'a@x.test', password: 'secret1', full_name: 'Alice' });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        const me = await A.call('GET', '/api/auth/me');
        assert.equal(me.json.user.email, 'a@x.test');
        assert.equal(me.json.user.user_metadata.full_name, 'Alice');
        assert.equal((await anon.call('GET', '/api/auth/me')).json.user, null);
    });
    await check('duplicate signup rejected, bad login rejected', async () => {
        const r = await anon.call('POST', '/api/auth/signup', { email: 'A@x.test', password: 'secret1' });
        assert.equal(r.status, 400);
        const l = await anon.call('POST', '/api/auth/login', { email: 'a@x.test', password: 'nope' });
        assert.equal(l.status, 400);
    });
    await check('anon cannot query', async () => {
        assert.equal((await anon.q({ table: 'teams', action: 'select' })).status, 401);
    });
    await check('profile readable, single() works', async () => {
        const me = (await A.call('GET', '/api/auth/me')).json.user;
        const r = await A.q({ table: 'profiles', action: 'select', select: '*', filters: [{ column: 'id', op: 'eq', value: me.id }], single: 'one' });
        assert.equal(r.json.data.full_name, 'Alice');
        const none = await A.q({ table: 'team_members', action: 'select', filters: [{ column: 'user_id', op: 'eq', value: me.id }], single: 'one' });
        assert.equal(none.status, 406); assert.equal(none.json.code, 'PGRST116');
    });
    await check('create team + admin membership', async () => {
        const me = (await A.call('GET', '/api/auth/me')).json.user;
        const t = await A.q({ table: 'teams', action: 'insert', values: { name: 'Team A', created_by: me.id }, returning: true, select: '*', single: 'one' });
        assert.equal(t.status, 200, JSON.stringify(t.json));
        teamId = t.json.data.id;
        const m = await A.q({ table: 'team_members', action: 'insert', values: { team_id: teamId, user_id: me.id, role: 'admin', status: 'approved' }, returning: true, single: 'one' });
        assert.equal(m.status, 200, JSON.stringify(m.json));
        const mem = await A.q({ table: 'team_members', action: 'select', select: '*, teams ( name )', filters: [{ column: 'user_id', op: 'eq', value: me.id }, { column: 'status', op: 'eq', value: 'approved' }], single: 'one' });
        assert.equal(mem.json.data.teams.name, 'Team A');
    });
    await check('players CRUD', async () => {
        const r = await A.q({ table: 'players', action: 'insert', values: { full_name: 'Zed', team_id: teamId }, returning: true, single: 'one' });
        p1 = r.json.data.player_id; assert.equal(typeof p1, 'number');
        p2 = (await A.q({ table: 'players', action: 'insert', values: { full_name: 'Amy', team_id: teamId, birth_date: '2000-05-06' }, returning: true, single: 'one' })).json.data.player_id;
        const list = await A.q({ table: 'players', action: 'select', select: '*', filters: [{ column: 'team_id', op: 'eq', value: teamId }], order: [{ column: 'full_name' }] });
        assert.deepEqual(list.json.data.map(p => p.full_name), ['Amy', 'Zed']);
        assert.equal(list.json.data[0].birth_date, '2000-05-06');
        const u = await A.q({ table: 'players', action: 'update', values: { level: '4.0' }, filters: [{ column: 'player_id', op: 'eq', value: p1 }, { column: 'team_id', op: 'eq', value: teamId }], returning: true, single: 'one' });
        assert.equal(u.json.data.level, '4.0');
    });
    await check('match with players, sets, stats and nested select', async () => {
        const m = await A.q({ table: 'matches', action: 'insert', values: { match_date: '2026-12-01', surface: 'hard', format: 'singles', status: 'completed', final_result: 'win', team_id: teamId }, returning: true, single: 'one' });
        matchId = m.json.data.match_id;
        await A.q({ table: 'match_players', action: 'insert', values: [
            { match_id: matchId, player_id: p1, display_name: 'Zed', side: 'A', role: 'player', is_tracked: true },
            { match_id: matchId, player_id: null, display_name: 'Opp', side: 'B', role: 'opponent_1', is_tracked: false }] });
        const s = await A.q({ table: 'sets', action: 'insert', values: { match_id: matchId, set_number: 1, games_side_a: 6, games_side_b: 3 }, returning: true, single: 'one' });
        setId = s.json.data.set_id;
        mpA = (await A.q({ table: 'match_players', action: 'select', select: 'match_player_id', filters: [{ column: 'match_id', op: 'eq', value: matchId }, { column: 'side', op: 'eq', value: 'A' }], single: 'one' })).json.data.match_player_id;
        const up = await A.q({ table: 'set_player_tech_stats', action: 'upsert', values: { set_id: setId, match_player_id: mpA, aces: 3 }, onConflict: 'set_id,match_player_id' });
        assert.equal(up.status, 200, JSON.stringify(up.json));
        const up2 = await A.q({ table: 'set_player_tech_stats', action: 'upsert', values: { set_id: setId, match_player_id: mpA, aces: 5 }, onConflict: 'set_id,match_player_id' });
        assert.equal(up2.status, 200);
        const d = await A.q({ table: 'matches', action: 'select', select: `*,
          match_players ( *, players:player_id ( full_name, avatar_url ) ),
          sets ( *, set_player_tech_stats (*), set_player_tactical_stats (*), set_player_physical_mental_stats (*) )`,
          filters: [{ column: 'match_id', op: 'eq', value: matchId }, { column: 'team_id', op: 'eq', value: teamId }], single: 'one' });
        const md = d.json.data;
        assert.equal(md.match_players.length, 2);
        assert.equal(md.match_players.find(x => x.side === 'A').players.full_name, 'Zed');
        assert.equal(md.match_players.find(x => x.side === 'B').players, null);
        assert.equal(md.sets[0].set_player_tech_stats[0].aces, 5);
        assert.deepEqual(md.sets[0].set_player_tactical_stats, []);
    });
    await check('!inner filter on embedded column', async () => {
        const other = (await A.q({ table: 'matches', action: 'insert', values: { match_date: '2026-11-01', surface: 'clay', team_id: teamId }, returning: true, single: 'one' })).json.data.match_id;
        await A.q({ table: 'match_players', action: 'insert', values: { match_id: other, player_id: p2, display_name: 'Amy', side: 'A', role: 'player' } });
        const r = await A.q({ table: 'matches', action: 'select', select: '*, match_players!inner( *, players( full_name ) )', filters: [{ column: 'match_players.player_id', op: 'eq', value: p1 }, { column: 'team_id', op: 'eq', value: teamId }, { column: 'match_date', op: 'gte', value: '2026-01-01' }], order: [{ column: 'match_date', ascending: false }] });
        assert.equal(r.json.data.length, 1); assert.equal(r.json.data[0].match_id, matchId);
        assert.equal(r.json.data[0].match_players.length, 1);
        const all = await A.q({ table: 'matches', action: 'select', select: 'match_id', filters: [{ column: 'status', op: 'in', value: ['completed', 'scheduled'] }], order: [{ column: 'match_date', ascending: false }] });
        assert.equal(all.json.data.length, 2); assert.equal(all.json.data[0].match_id, matchId);
        const lim = await A.q({ table: 'matches', action: 'select', select: 'match_id', order: [{ column: 'match_id' }], limit: 1, offset: 1 });
        assert.equal(lim.json.data.length, 1);
    });
    await check('rating rpc + numeric types', async () => {
        // Pages opened before an update still send their own rows: those are ignored
        const r = await A.call('POST', '/api/rpc/replace_team_rating_history', { p_team_id: teamId, p_rows: [{ player_id: p1, match_id: matchId, seq: 1, kind: 'match', event_date: '2026-12-01', result: 'win', format: 'singles', rating_before: 1500, rating_after: 2500, delta: 1000, k_factor: 32 }] });
        assert.equal(r.json.data, 1);
        const h = await A.q({ table: 'rating_history', action: 'select', select: 'player_id, rating_after', filters: [{ column: 'team_id', op: 'eq', value: teamId }], order: [{ column: 'seq' }], limit: 1000, offset: 0 });
        assert.equal(Number(h.json.data[0].rating_after), 1016, 'new player beats a guest: 1000 + 32 / 2');
        const raw = await A.q({ table: 'rating_history', action: 'insert', values: { team_id: teamId, player_id: p1, seq: 9, kind: 'match', event_date: '2026-12-01', rating_before: 1, rating_after: 3000, delta: 1 } });
        assert.equal(raw.status, 403, 'nobody writes ratings directly');
        assert.equal(fs.readFileSync(`${SERVER}/src/elo.ts`, 'utf8'), fs.readFileSync(`${SERVER}/../src/lib/elo.ts`, 'utf8'), 'copy src/lib/elo.ts to server/src/elo.ts');
        const s = await A.q({ table: 'team_elo_settings', action: 'upsert', values: { team_id: teamId, rules: { k: 40 } } });
        assert.equal(s.status, 200, JSON.stringify(s.json));
        const g = await A.q({ table: 'team_elo_settings', action: 'select', select: 'rules', filters: [{ column: 'team_id', op: 'eq', value: teamId }], single: 'maybe' });
        assert.equal(g.json.data.rules.k, 40);
    });
    await check('tournament + public link', async () => {
        const t = await A.q({ table: 'tournaments', action: 'insert', values: { name: 'Cup', event_date: '2026-12-20', team_id: teamId, scoring: { sets: 1 }, start_time: '09:00' }, returning: true, select: 'id', single: 'one' });
        tid = t.json.data.id;
        const pairs = await A.q({ table: 'tournament_pairs', action: 'insert', values: [{ tournament_id: tid, seed: 1, player1_name: 'Zed', player1_id: p1 }, { tournament_id: tid, seed: 2, player1_name: 'Amy' }], returning: true, select: '*' });
        assert.equal(pairs.json.data.length, 2);
        await A.q({ table: 'matches', action: 'insert', values: [{ team_id: teamId, tournament_id: tid, match_date: '2026-12-20', surface: 'hard', status: 'scheduled', match_no: 1, scheduled_time: '09:30', pair_a_id: pairs.json.data[0].id, pair_b_id: pairs.json.data[1].id }], returning: true, select: 'match_id, match_no' });
        const list = await A.q({ table: 'tournaments', action: 'select', select: '*, tournament_pairs(id), matches(match_id, status)', filters: [{ column: 'team_id', op: 'eq', value: teamId }], order: [{ column: 'event_date', ascending: false }] });
        assert.equal(list.json.data[0].tournament_pairs.length, 2); assert.equal(list.json.data[0].matches.length, 1);
        assert.equal(list.json.data[0].start_time, '09:00:00');
        token = crypto.randomUUID();
        await A.q({ table: 'tournaments', action: 'update', values: { public_token: token }, filters: [{ column: 'id', op: 'eq', value: tid }] });
        const pub = await anon.call('POST', '/api/rpc/get_public_tournament', { p_token: token });
        assert.equal(pub.json.data.tournament.name, 'Cup'); assert.equal(pub.json.data.matches[0].scheduled_time, '09:30:00');
        const bad = await anon.call('POST', '/api/rpc/get_public_tournament', { p_token: crypto.randomUUID() });
        assert.equal(bad.json.data, null);
    });
    await check('link preview tags + picture for a public tournament', async () => {
        const meta = await fetch(`${API}/api/share/meta/t/${token}`);
        assert.equal(meta.status, 200);
        const html = await meta.text();
        assert.match(html, /<title>Cup · TennisTrack<\/title>/);
        assert.match(html, /property="og:url" content="http:\/\/app\.test\/t\//);
        assert.match(html, new RegExp(`property="og:image" content="http://app\\.test/api/share/image/t/${token}\\.png\\?v=[0-9a-f]+"`));
        assert.match(html, /2 pairs, 0 of 1 matches played/);
        const imgUrl = html.match(/property="og:image" content="http:\/\/app\.test([^"]+)"/)[1];
        const img = await fetch(API + imgUrl);
        assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/png');
        const png = Buffer.from(await img.arrayBuffer());
        assert.equal(png.readUInt32BE(16), 1200); assert.equal(png.readUInt32BE(20), 630);
        // Unknown or malformed token: empty 404, so nginx falls back to the defaults
        const unknown = await fetch(`${API}/api/share/meta/t/${crypto.randomUUID()}`);
        assert.equal(unknown.status, 404); assert.equal(await unknown.text(), '');
        assert.equal((await fetch(`${API}/api/share/meta/t/not-a-token`)).status, 404);
        assert.equal((await fetch(`${API}/api/share/image/t/${crypto.randomUUID()}.png`)).status, 404);
        // With an uploaded poster, that becomes the picture (no fixed size then)
        const poster = `/uploads/posters/${crypto.randomUUID()}.jpg`;
        const set = await A.q({ table: 'tournaments', action: 'update', values: { poster_url: poster }, filters: [{ column: 'id', op: 'eq', value: tid }] });
        assert.equal(set.status, 200, JSON.stringify(set.json));
        const withPoster = await (await fetch(`${API}/api/share/meta/t/${token}`)).text();
        assert.ok(withPoster.includes(`property="og:image" content="http://app.test${poster}"`), withPoster);
        assert.doesNotMatch(withPoster, /og:image:width/);
        await A.q({ table: 'tournaments', action: 'update', values: { poster_url: null }, filters: [{ column: 'id', op: 'eq', value: tid }] });
    });
    await check('other user cannot see or touch team data', async () => {
        await B.call('POST', '/api/auth/signup', { email: 'b@x.test', password: 'secret2', full_name: 'Bob' });
        const ps = await B.q({ table: 'players', action: 'select' });
        assert.deepEqual(ps.json.data, []);
        const sets = await B.q({ table: 'set_player_tech_stats', action: 'select' });
        assert.deepEqual(sets.json.data, []);
        const ins = await B.q({ table: 'players', action: 'insert', values: { full_name: 'Hack', team_id: teamId } });
        assert.equal(ins.status, 403, 'insert into other team');
        const upd = await B.q({ table: 'players', action: 'update', values: { full_name: 'Hack' }, filters: [{ column: 'player_id', op: 'eq', value: p1 }], returning: true });
        assert.deepEqual(upd.json.data, []);
        const up = await B.q({ table: 'set_player_tech_stats', action: 'upsert', values: { set_id: setId, match_player_id: mpA, aces: 99 }, onConflict: 'set_id,match_player_id' });
        assert.equal(up.status, 403, 'upsert other team stats');
        await B.q({ table: 'matches', action: 'delete', filters: [{ column: 'match_id', op: 'eq', value: matchId }] });
        const still = await A.q({ table: 'matches', action: 'select', select: 'match_id', filters: [{ column: 'match_id', op: 'eq', value: matchId }] });
        assert.equal(still.json.data.length, 1);
        const rpc = await B.call('POST', '/api/rpc/replace_team_rating_history', { p_team_id: teamId, p_rows: [] });
        assert.equal(rpc.status, 403, 'rpc other team');
        const fake = await B.q({ table: 'team_members', action: 'insert', values: { team_id: teamId, user_id: (await B.call('GET', '/api/auth/me')).json.user.id, role: 'admin', status: 'approved' } });
        assert.equal(fake.status, 403, 'self-made admin');
        const injection = await B.q({ table: 'players', action: 'select', select: 'full_name, "x"; drop table players; --' });
        assert.equal(injection.status, 400);
    });
    await check('join request -> approve -> access', async () => {
        const bId = (await B.call('GET', '/api/auth/me')).json.user.id;
        const teams = await B.q({ table: 'teams', action: 'select', select: '*', order: [{ column: 'created_at', ascending: false }] });
        assert.equal(teams.json.data.length, 1);
        const req = await B.q({ table: 'team_members', action: 'insert', values: { team_id: teamId, user_id: bId, role: 'member', status: 'pending' }, returning: true, single: 'one' });
        assert.equal(req.status, 200, JSON.stringify(req.json));
        const dup = await B.q({ table: 'team_members', action: 'insert', values: { team_id: teamId, user_id: bId, role: 'member', status: 'pending' } });
        assert.equal(dup.json.code, '23505');
        const self = await B.q({ table: 'team_members', action: 'update', values: { status: 'approved' }, filters: [{ column: 'id', op: 'eq', value: req.json.data.id }], returning: true });
        assert.notEqual(self.status, 200, 'user must not approve self');
        const selfAdmin = await B.q({ table: 'team_members', action: 'update', values: { status: 'approved', role: 'admin' }, filters: [{ column: 'id', op: 'eq', value: req.json.data.id }], returning: true });
        assert.notEqual(selfAdmin.status, 200, 'user must not make self admin');
        const pending = await A.q({ table: 'team_members', action: 'select', select: '*, profiles ( full_name )', filters: [{ column: 'team_id', op: 'eq', value: teamId }, { column: 'status', op: 'eq', value: 'pending' }] });
        assert.equal(pending.json.data[0].profiles.full_name, 'Bob');
        // Raw writes to team_members are no longer allowed for admins; the members API is.
        const raw = await A.q({ table: 'team_members', action: 'update', values: { status: 'approved' }, filters: [{ column: 'id', op: 'eq', value: req.json.data.id }], returning: true });
        assert.deepEqual(raw.json.data, [], 'raw admin update must not apply');
        assert.equal((await B.call('PATCH', `/api/teams/${teamId}/members/${req.json.data.id}`, { status: 'approved' })).status, 403, 'non-admin approve');
        const ok = await A.call('PATCH', `/api/teams/${teamId}/members/${req.json.data.id}`, { status: 'approved' });
        assert.equal(ok.json.data.status, 'approved', JSON.stringify(ok.json));
        assert.equal(ok.json.data.email, 'b@x.test');
        const ps = await B.q({ table: 'players', action: 'select' });
        assert.equal(ps.json.data.length, 2);
        const off = await A.call('PATCH', `/api/teams/${teamId}/members/${req.json.data.id}`, { is_active: false });
        assert.equal(off.status, 200);
        assert.equal((await B.q({ table: 'players', action: 'select' })).json.data.length, 0);
        bMembership = req.json.data.id;
    });
    await check('viewer role can read but not write', async () => {
        const r = await A.call('PATCH', `/api/teams/${teamId}/members/${bMembership}`, { is_active: true, role: 'viewer' });
        assert.equal(r.json.data.role, 'viewer', JSON.stringify(r.json));
        assert.equal((await B.q({ table: 'players', action: 'select' })).json.data.length, 2);
        const ins = await B.q({ table: 'players', action: 'insert', values: { full_name: 'Nope', team_id: teamId } });
        assert.equal(ins.status, 403, 'viewer insert');
        const upd = await B.q({ table: 'players', action: 'update', values: { full_name: 'Nope' }, filters: [{ column: 'player_id', op: 'eq', value: p1 }], returning: true });
        assert.deepEqual(upd.json.data, [], 'viewer update');
        const rpc = await B.call('POST', '/api/rpc/replace_team_rating_history', { p_team_id: teamId, p_rows: [] });
        assert.equal(rpc.status, 403, 'viewer rpc');
        assert.equal((await A.call('PATCH', `/api/teams/${teamId}/members/${bMembership}`, { role: 'boss' })).status, 400);
        assert.equal((await B.call('GET', `/api/teams/${teamId}/members`)).status, 403, 'viewer cannot list emails');
        const back = await A.call('PATCH', `/api/teams/${teamId}/members/${bMembership}`, { role: 'member' });
        assert.equal(back.json.data.role, 'member');
        const ins2 = await B.q({ table: 'players', action: 'insert', values: { full_name: 'Yes', team_id: teamId }, returning: true, single: 'one' });
        assert.equal(ins2.status, 200, JSON.stringify(ins2.json));
        await A.q({ table: 'players', action: 'delete', filters: [{ column: 'player_id', op: 'eq', value: ins2.json.data.player_id }] });
    });
    await check('a match is saved whole or not at all', async () => {
        const players = [
            { player_id: p1, display_name: 'Zed', side: 'A', role: 'player', is_tracked: true },
            { player_id: p2, display_name: 'Amy', side: 'B', role: 'opponent_1', is_tracked: false },
        ];
        const match = { team_id: teamId, match_date: '2026-12-02', status: 'completed', final_result: 'loss', created_by: crypto.randomUUID() };
        const count = async () => (await A.q({ table: 'matches', action: 'select', select: 'match_id' })).json.data.length;
        const before = await count();
        const bad = await B.call('POST', '/api/matches', { match, players, sets: [{ set: { set_number: 1, games_side_a: 1, games_side_b: 6 } }, { set: { set_number: 2, nonsense: 1 } }] });
        assert.equal(bad.status, 400);
        assert.equal(await count(), before, 'nothing kept');
        const ok = await B.call('POST', '/api/matches', { match, players, sets: [{ set: { set_number: 1, games_side_a: 1, games_side_b: 6 } }] });
        assert.equal(ok.status, 200, JSON.stringify(ok.json));
        assert.equal(ok.json.data.created_by, (await B.call('GET', '/api/auth/me')).json.user.id, 'the real author');
        memberMatch = ok.json.data.match_id;
        const h = await A.q({ table: 'rating_history', action: 'select', select: 'result', filters: [{ column: 'match_id', op: 'eq', value: memberMatch }] });
        assert.equal(h.json.data.length, 2, 'rated right away');
        assert.equal((await session().call('POST', '/api/matches', { match, players })).status, 401);
    });
    await check('a match sent twice with the same client_id is saved once', async () => {
        const match = { team_id: teamId, match_date: '2026-12-02', status: 'completed', client_id: crypto.randomUUID() };
        const send = who => who.call('POST', '/api/matches', { match, players: [], sets: [{ set: { set_number: 1, games_side_a: 6, games_side_b: 1 } }] });
        const ids = [...await Promise.all([send(A), send(A)]), await send(A)].map(r => r.json.data?.match_id);
        assert.ok(ids[0]);
        assert.deepEqual(ids, [ids[0], ids[0], ids[0]]);
        const other = await send(B);
        assert.notEqual(other.json.data.match_id, ids[0], "never someone else's match");
        const sets = await A.q({ table: 'sets', action: 'select', select: 'set_id', filters: [{ column: 'match_id', op: 'eq', value: ids[0] }] });
        assert.equal(sets.json.data.length, 1);
        assert.equal((await A.call('POST', '/api/matches', { match: { ...match, client_id: 'x' } })).status, 400);
        await A.q({ table: 'matches', action: 'delete', filters: [{ column: 'match_id', op: 'in', value: [ids[0], other.json.data.match_id] }] });
    });
    await check('members change their own matches only, and delete none', async () => {
        const of = id => [{ column: 'match_id', op: 'eq', value: id }];
        const edit = (who, id, notes) => who.q({ table: 'matches', action: 'update', values: { notes }, filters: of(id), returning: true });
        assert.deepEqual((await edit(B, matchId, 'x')).json.data, [], "someone else's match");
        assert.equal((await edit(B, memberMatch, 'mine')).json.data[0].notes, 'mine');
        assert.equal((await edit(A, memberMatch, 'admin')).json.data[0].notes, 'admin');
        assert.equal((await B.call('PUT', `/api/matches/${matchId}`, { match: { notes: 'x' } })).status, 403);
        assert.equal((await B.q({ table: 'sets', action: 'insert', values: { match_id: matchId, set_number: 5 } })).status, 403, 'sets of it');
        await B.q({ table: 'sets', action: 'update', values: { games_side_a: 0 }, filters: of(matchId) });
        await B.q({ table: 'match_players', action: 'delete', filters: of(matchId) });
        const kept = (await A.q({ table: 'matches', action: 'select', select: 'match_players(*), sets(*)', filters: of(matchId), single: 'one' })).json.data;
        assert.equal(kept.match_players.length, 2); assert.equal(kept.sets[0].games_side_a, 6);
        // Taking it over is not possible either
        assert.equal((await B.q({ table: 'matches', action: 'upsert', values: { match_id: matchId, team_id: teamId, match_date: '2026-12-01' } })).status, 403);
        await A.q({ table: 'matches', action: 'update', values: { created_by: (await B.call('GET', '/api/auth/me')).json.user.id, notes: null }, filters: of(matchId) });
        assert.deepEqual((await edit(B, matchId, 'x')).json.data, [], 'created_by cannot be set');
        for (const id of [matchId, memberMatch]) await B.q({ table: 'matches', action: 'delete', filters: of(id) });
        await B.q({ table: 'players', action: 'delete', filters: [{ column: 'player_id', op: 'eq', value: p2 }] });
        assert.equal((await A.q({ table: 'matches', action: 'select', filters: [{ column: 'match_id', op: 'in', value: [matchId, memberMatch] }] })).json.data.length, 2);
        assert.equal((await A.q({ table: 'players', action: 'select', filters: [{ column: 'player_id', op: 'eq', value: p2 }] })).json.data.length, 1);
        // A tournament match can be scored by any member
        const t = (await A.q({ table: 'tournaments', action: 'insert', values: { team_id: teamId, name: 'Shared', event_date: '2026-12-05' }, returning: true, single: 'one' })).json.data.id;
        const tm = (await A.q({ table: 'matches', action: 'insert', values: { team_id: teamId, tournament_id: t, match_date: '2026-12-05', status: 'scheduled' }, returning: true, single: 'one' })).json.data.match_id;
        assert.equal((await edit(B, tm, 'court 2')).json.data.length, 1);
        await B.q({ table: 'tournaments', action: 'delete', filters: [{ column: 'id', op: 'eq', value: t }] });
        assert.equal((await A.q({ table: 'tournaments', action: 'select', filters: [{ column: 'id', op: 'eq', value: t }] })).json.data.length, 1, 'not their tournament');
        await A.q({ table: 'tournaments', action: 'delete', filters: [{ column: 'id', op: 'eq', value: t }] });
    });
    await check('changing players keeps their rows; a wrong row changes nothing', async () => {
        const rows = async () => (await A.q({ table: 'match_players', action: 'select', filters: [{ column: 'match_id', op: 'eq', value: memberMatch }], order: [{ column: 'match_player_id' }] })).json.data;
        const [a, b] = await rows();
        const player = { player_id: null, display_name: 'Guest', side: 'B', role: 'opponent_1', is_tracked: false };
        assert.equal((await B.call('PUT', `/api/matches/${memberMatch}`, { match: { location: 'Moved' }, players: [{ ...player, match_player_id: mpA }] })).status, 409);
        assert.equal((await A.q({ table: 'matches', action: 'select', select: 'location', filters: [{ column: 'match_id', op: 'eq', value: memberMatch }], single: 'one' })).json.data.location, null);
        assert.equal((await B.call('PUT', `/api/matches/${memberMatch}`, { match: { location: 'Court 1' }, players: [{ ...player, match_player_id: b.match_player_id }] })).status, 200);
        const after = await rows();
        assert.deepEqual(after.map(r => r.match_player_id), [a.match_player_id, b.match_player_id]);
        assert.equal(after[1].display_name, 'Guest');
        assert.equal((await B.call('PUT', `/api/matches/${memberMatch}`, { match: { location: 'Court 1' }, players: [{ ...b }] })).status, 200);
    });
    await check('deleted matches and players can be restored by an admin', async () => {
        const full = async () => (await A.q({ table: 'matches', action: 'select', select: '*, match_players(*), sets(*, set_player_tech_stats(*))', filters: [{ column: 'match_id', op: 'eq', value: matchId }] })).json.data[0];
        const before = await full();
        assert.ok(before.sets[0].set_player_tech_stats.length, 'has stats');
        await A.q({ table: 'matches', action: 'delete', filters: [{ column: 'match_id', op: 'eq', value: matchId }] });
        await A.q({ table: 'players', action: 'delete', filters: [{ column: 'player_id', op: 'eq', value: p2 }] });
        assert.equal((await B.call('GET', `/api/teams/${teamId}/deleted`)).status, 403);
        const list = (await A.call('GET', `/api/teams/${teamId}/deleted`)).json.data;
        const match = list.find(d => d.kind === 'match'), player = list.find(d => d.kind === 'player' && d.label === 'Amy');
        assert.match(match.label, /^Zed vs Opp · .*2026-/); assert.equal(match.deleted_by_name, 'Alice');
        const restore = (who, d) => who.call('POST', `/api/teams/${teamId}/deleted/${d.id}/restore`);
        assert.equal((await restore(B, match)).status, 403);
        const done = await restore(A, match);
        assert.equal(done.status, 200, JSON.stringify(done.json));
        assert.deepEqual(await full(), before, 'everything is back');
        assert.equal((await restore(A, match)).status, 404, 'once');
        assert.equal((await restore(A, player)).status, 200);
        const mp = (await A.q({ table: 'match_players', action: 'select', filters: [{ column: 'match_id', op: 'eq', value: memberMatch }, { column: 'side', op: 'eq', value: 'B' }], single: 'one' })).json.data;
        assert.equal(mp.player_id, p2, 'linked to their matches again');
        const h = await A.q({ table: 'rating_history', action: 'select', filters: [{ column: 'player_id', op: 'eq', value: p2 }] });
        assert.equal(h.json.data.length, 1, 'rated again');
    });
    await check('people saving at the same time all count for the ratings', async () => {
        const names = await Promise.all([1, 2, 3, 4, 5, 6].map(async i => (await A.q({ table: 'players', action: 'insert', values: { full_name: `Same ${i}`, team_id: teamId }, returning: true, single: 'one' })).json.data.player_id));
        const saved = await Promise.all(names.map((id, i) => (i % 2 ? A : B).call('POST', '/api/matches', {
            match: { team_id: teamId, match_date: '2026-12-03', status: 'completed', final_result: 'win' },
            players: [{ player_id: id, display_name: 'x', side: 'A', role: 'player', is_tracked: true }, { player_id: null, display_name: 'Guest', side: 'B', role: 'opponent_1', is_tracked: false }],
        })));
        const h = await A.q({ table: 'rating_history', action: 'select', filters: [{ column: 'player_id', op: 'in', value: names }] });
        assert.equal(h.json.data.length, 6);
        await A.q({ table: 'matches', action: 'delete', filters: [{ column: 'match_id', op: 'in', value: saved.map(r => r.json.data.match_id) }] });
        await A.q({ table: 'players', action: 'delete', filters: [{ column: 'player_id', op: 'in', value: names }] });
    });
    await check('admin cannot change or remove self', async () => {
        const list = await A.call('GET', `/api/teams/${teamId}/members`);
        const mine = list.json.data.find(m => m.email === 'a@x.test');
        assert.equal(mine.role, 'admin');
        assert.equal((await A.call('PATCH', `/api/teams/${teamId}/members/${mine.id}`, { role: 'member' })).status, 400);
        assert.equal((await A.call('DELETE', `/api/teams/${teamId}/members/${mine.id}`)).status, 400);
        assert.equal((await A.call('POST', `/api/teams/${teamId}/members/${mine.id}/reset-password`)).status, 400);
    });
    await check('admin adds a new account, temp password must be changed', async () => {
        const add = await A.call('POST', `/api/teams/${teamId}/members`, { email: 'New@x.test', full_name: 'Neo', role: 'viewer' });
        assert.equal(add.status, 200, JSON.stringify(add.json));
        assert.equal(add.json.data.created_account, true);
        assert.equal(add.json.data.member.role, 'viewer');
        assert.equal(add.json.data.member.email, 'new@x.test');
        const temp = add.json.data.temp_password;
        assert.ok(temp && temp.length >= 8);
        const N = session();
        const l = await N.call('POST', '/api/auth/login', { email: 'new@x.test', password: temp });
        assert.equal(l.json.user.must_change_password, true);
        assert.equal((await N.q({ table: 'players', action: 'select' })).json.data.length, 2);
        const bad = await N.call('POST', '/api/auth/change-password', { current_password: 'wrong', new_password: 'mynewpass' });
        assert.equal(bad.status, 400);
        const ch = await N.call('POST', '/api/auth/change-password', { current_password: temp, new_password: 'mynewpass' });
        assert.equal(ch.status, 200, JSON.stringify(ch.json));
        assert.equal(ch.json.user.must_change_password, false);
        assert.equal((await N.call('GET', '/api/auth/me')).json.user.email, 'new@x.test', 'session kept after own change');
        const again = await A.call('POST', `/api/teams/${teamId}/members`, { email: 'new@x.test' });
        assert.equal(again.json.code, 'already_member');
        newSession = N;
    });
    await check('admin adds an existing account without a team; no password reset until they sign in', async () => {
        const C = session();
        await C.call('POST', '/api/auth/signup', { email: 'c@x.test', password: 'secret3', full_name: 'Cara' });
        const add = await A.call('POST', `/api/teams/${teamId}/members`, { email: 'c@x.test', role: 'member' });
        assert.equal(add.status, 200, JSON.stringify(add.json));
        assert.equal(add.json.data.temp_password, null, 'keeps their own password');
        assert.equal(add.json.data.member.awaiting_sign_in, true);
        const reset = await A.call('POST', `/api/teams/${teamId}/members/${add.json.data.member.id}/reset-password`);
        assert.equal(reset.status, 403); assert.equal(reset.json.code, 'awaiting_sign_in');
        assert.ok((await C.q({ table: 'players', action: 'select' })).json.data.length >= 1, 'can read the team');
        const pc = new pgPkg.Client({ connectionString: url });
        await pc.connect();
        await pc.query("update app_users set last_sign_in_at = now() + interval '1 second' where email = 'c@x.test'"); // = signs in (saves a rate-limited login)
        await pc.end();
        const after = (await A.call('GET', `/api/teams/${teamId}/members`)).json.data.find(m => m.email === 'c@x.test');
        assert.equal(after.awaiting_sign_in, false);
        assert.equal((await A.call('DELETE', `/api/teams/${teamId}/members/${after.id}`)).status, 200);
        assert.equal((await C.q({ table: 'players', action: 'select' })).json.data.length, 0, 'removed member loses access');
        assert.equal((await C.call('GET', '/api/auth/me')).json.user.email, 'c@x.test', 'account kept');
    });
    await check('join request is approved through the add form', async () => {
        const c2 = new pgPkg.Client({ connectionString: url });
        await c2.connect();
        const cId = (await c2.query("select id from app_users where email = 'c@x.test'")).rows[0].id;
        await c2.query("insert into team_members (team_id, user_id, role, status) values ($1, $2, 'member', 'pending')", [teamId, cId]);
        await c2.end();
        const ok = await A.call('POST', `/api/teams/${teamId}/members`, { email: 'c@x.test', role: 'viewer' });
        assert.equal(ok.json.data.member.awaiting_sign_in, false, 'they asked: no wait');
        assert.equal(ok.json.data.created_account, false);
        assert.equal(ok.json.data.temp_password, null);
        assert.equal(ok.json.data.member.status, 'approved');
        assert.equal(ok.json.data.member.role, 'viewer');
        const rm = await A.call('DELETE', `/api/teams/${teamId}/members/${ok.json.data.member.id}`);
        assert.equal(rm.status, 200);
    });
    await check('admin resets a password: old sessions end, temp must be changed', async () => {
        const list = await A.call('GET', `/api/teams/${teamId}/members`);
        const neo = list.json.data.find(m => m.email === 'new@x.test');
        assert.equal((await B.call('POST', `/api/teams/${teamId}/members/${neo.id}/reset-password`)).status, 403, 'member cannot reset');
        const r = await A.call('POST', `/api/teams/${teamId}/members/${neo.id}/reset-password`);
        assert.equal(r.status, 200, JSON.stringify(r.json));
        const temp = r.json.data.temp_password;
        assert.equal((await newSession.call('GET', '/api/auth/me')).json.user, null, 'old session ended');
        assert.equal((await newSession.q({ table: 'players', action: 'select' })).status, 401);
        const N = session();
        assert.equal((await N.call('POST', '/api/auth/login', { email: 'new@x.test', password: 'mynewpass' })).status, 400, 'old password gone');
        const l = await N.call('POST', '/api/auth/login', { email: 'new@x.test', password: temp });
        assert.equal(l.json.user.must_change_password, true);
        const c = new pgPkg.Client({ connectionString: url });
        await c.connect();
        const { rows } = await c.query("select password_hash from app_users where email = 'new@x.test'");
        await c.end();
        assert.ok(rows[0].password_hash.startsWith('$2') && !rows[0].password_hash.includes(temp), 'only a bcrypt hash is stored');
    });
    await check('forgot password by email: single-use, expiring link, no account leak', async () => {
        const anon2 = session();
        assert.equal((await anon2.call('GET', '/api/auth/config')).json.data.password_reset_email, true);
        const unknown = await anon2.call('POST', '/api/auth/forgot-password', { email: 'nobody@x.test' });
        assert.equal(unknown.status, 200);
        assert.deepEqual(unknown.json, { ok: true });
        await sleep(400);
        assert.equal(sentMail.length, 0, 'no mail for unknown email');

        const known = await anon2.call('POST', '/api/auth/forgot-password', { email: 'NEW@x.test' });
        assert.deepEqual(known.json, unknown.json, 'same answer either way');
        for (let i = 0; i < 20 && !sentMail.length; i++) await sleep(100);
        assert.equal(sentMail.length, 1);
        const m = sentMail[0];
        assert.equal(m.path, '/emails');
        assert.equal(m.auth, 'Bearer re_test_key');
        assert.deepEqual(m.body.to, ['new@x.test']);
        assert.equal(m.body.from, 'TennisTrack <no-reply@x.test>');
        const token = decodeURIComponent(m.body.text.match(/http:\/\/app\.test\/reset-password\?token=(\S+)/)[1]);

        await anon2.call('POST', '/api/auth/forgot-password', { email: 'new@x.test' });
        await sleep(400);
        assert.equal(sentMail.length, 1, 'cooldown: no second mail right away');

        const c = new pgPkg.Client({ connectionString: url });
        await c.connect();
        const stored = (await c.query('select token_hash from password_reset_tokens')).rows;
        assert.equal(stored.length, 1);
        assert.notEqual(stored[0].token_hash, token, 'only a hash is stored');

        assert.equal((await anon2.call('POST', '/api/auth/reset-password', { token: 'x'.repeat(43), new_password: 'resetpass1' })).json.code, 'invalid_token');
        assert.equal((await anon2.call('POST', '/api/auth/reset-password', { token, new_password: '123' })).json.code, 'weak_password');
        const ok = await anon2.call('POST', '/api/auth/reset-password', { token, new_password: 'resetpass1' });
        assert.equal(ok.status, 200, JSON.stringify(ok.json));
        assert.equal(ok.json.user.email, 'new@x.test');
        assert.equal(ok.json.user.must_change_password, false);
        assert.equal((await anon2.call('GET', '/api/auth/me')).json.user.email, 'new@x.test', 'signed in after reset');
        assert.equal((await anon2.call('POST', '/api/auth/reset-password', { token, new_password: 'resetpass2' })).json.code, 'invalid_token', 'single use');

        // Expired links don't work
        await c.query("update password_reset_tokens set created_at = now() - interval '1 hour'");
        await anon2.call('POST', '/api/auth/forgot-password', { email: 'new@x.test' });
        for (let i = 0; i < 20 && sentMail.length < 2; i++) await sleep(100);
        assert.equal(sentMail.length, 2);
        const token2 = decodeURIComponent(sentMail[1].body.text.match(/token=(\S+)/)[1]);
        await c.query("update password_reset_tokens set expires_at = now() - interval '1 second' where used_at is null");
        await c.end();
        assert.equal((await anon2.call('POST', '/api/auth/reset-password', { token: token2, new_password: 'resetpass2' })).json.code, 'invalid_token', 'expired');

        const l = await session().call('POST', '/api/auth/login', { email: 'new@x.test', password: 'resetpass1' });
        assert.equal(l.status, 200);
    });
    await check('delete cascades', async () => {
        const del = await A.q({ table: 'matches', action: 'delete', filters: [{ column: 'match_id', op: 'eq', value: matchId }, { column: 'team_id', op: 'eq', value: teamId }] });
        assert.equal(del.status, 200);
        assert.deepEqual((await A.q({ table: 'sets', action: 'select', filters: [{ column: 'match_id', op: 'eq', value: matchId }] })).json.data, []);
    });
    await check('avatar upload', async () => {
        const fd = new FormData();
        fd.append('file', new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), 'a.png');
        const r = await fetch(API + '/api/uploads/avatar', { method: 'POST', body: fd, headers: { cookie: A.cookie } });
        const j = await r.json();
        assert.equal(r.status, 200, JSON.stringify(j));
        const g = await fetch(API + j.data.url);
        assert.equal(g.status, 200); assert.equal(g.headers.get('x-content-type-options'), 'nosniff');
        const bad = new FormData(); bad.append('file', new Blob(['<html>'], { type: 'text/html' }), 'x.html');
        assert.equal((await fetch(API + '/api/uploads/avatar', { method: 'POST', body: bad, headers: { cookie: A.cookie } })).status, 400);
        assert.equal((await fetch(API + '/api/uploads/avatar', { method: 'POST', body: fd })).status, 401);
    });
    await check('tournament poster upload + info on public page', async () => {
        const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
        const form = (buf, type, name) => { const f = new FormData(); f.append('file', new Blob([buf], { type }), name); return f; };
        const up = (query, body, cookie) => fetch(API + '/api/uploads/poster' + query, { method: 'POST', body, headers: cookie ? { cookie } : {} });
        const r = await up(`?team_id=${teamId}`, form(png, 'image/png', 'p.png'), A.cookie);
        const j = await r.json();
        assert.equal(r.status, 200, JSON.stringify(j));
        assert.match(j.data.url, /^\/uploads\/posters\/[0-9a-f-]{36}\.png$/);
        assert.equal((await fetch(API + j.data.url)).status, 200);
        // Wrong type, fake image, too big, no team, no login, other team
        assert.equal((await up(`?team_id=${teamId}`, form(Buffer.from('<svg/>'), 'image/svg+xml', 'x.svg'), A.cookie)).status, 400);
        assert.equal((await up(`?team_id=${teamId}`, form(Buffer.from('<html>hello</html>'), 'image/png', 'x.png'), A.cookie)).status, 400);
        assert.equal((await up(`?team_id=${teamId}`, form(Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024)]), 'image/png', 'big.png'), A.cookie)).status, 400);
        assert.equal((await up('', form(png, 'image/png', 'p.png'), A.cookie)).status, 400);
        assert.equal((await up(`?team_id=${teamId}`, form(png, 'image/png', 'p.png'))).status, 401);
        const C = session();
        await C.call('POST', '/api/auth/signup', { email: 'poster.only@y.test', password: 'secret3', full_name: 'Cee' });
        assert.equal((await up(`?team_id=${teamId}`, form(png, 'image/png', 'p.png'), C.cookie)).status, 403);
        // Save it with the info fields; the public page shows them
        const upd = await A.q({ table: 'tournaments', action: 'update', values: { poster_url: j.data.url, rules: '- Rule one', prizes: 'Cup', organizer: 'Club', contact: '0909' }, filters: [{ column: 'id', op: 'eq', value: tid }], returning: true });
        assert.equal(upd.status, 200, JSON.stringify(upd.json));
        const pub = await anon.call('POST', '/api/rpc/get_public_tournament', { p_token: token });
        const pt = pub.json.data.tournament;
        assert.equal(pt.poster_url, j.data.url); assert.equal(pt.rules, '- Rule one'); assert.equal(pt.prizes, 'Cup');
        assert.equal(pt.organizer, 'Club'); assert.equal(pt.contact, '0909');
        // Only our own uploads can be the poster, not outside links
        const ext = await A.q({ table: 'tournaments', action: 'update', values: { poster_url: 'https://evil.test/x.png' }, filters: [{ column: 'id', op: 'eq', value: tid }] });
        assert.equal(ext.status, 400);
    });
    await check('imported $2a$ bcrypt hash logs in', async () => {
        const c = new pgPkg.Client({ connectionString: url });
        await c.connect();
        // $2a$ hash of "password123" (bcrypt cost 10), as in accounts imported from the old system
        const bcrypt = (await import('bcryptjs')).default;
        const hash = bcrypt.hashSync('password123', 10).replace(/^\$2b\$/, '$2a$');
        await c.query("insert into app_users (email, password_hash) values ('old@x.test', $1)", [hash]);
        await c.end();
        const l = await anon.call('POST', '/api/auth/login', { email: 'OLD@x.test', password: 'password123' });
        assert.equal(l.status, 200, JSON.stringify(l.json));
    });
    await check('activity: guest page views, masked share token', async () => {
        const G = session();
        const r = await G.call('POST', '/api/activity/view', { path: `/t/${token}?x=1` });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        assert.match(G.cookie, /tt_vid=/);
        await G.call('POST', '/api/activity/view', { path: '/' });
        assert.equal((await G.call('POST', '/api/activity/view', { path: 'http://evil' })).status, 400);
        await A.call('POST', '/api/activity/view', { path: `/dashboard/players/${p1}` });
        assert.equal((await A.call('GET', '/api/auth/me')).json.user.email, 'a@x.test', 'visitor cookie keeps the session');
    });
    await check('activity: team admin sees own team, others cannot', async () => {
        await new Promise(r => setTimeout(r, 300)); // logging is fire-and-forget
        const acc = await A.call('GET', '/api/activity/access');
        assert.equal(acc.json.data.allowed, true); assert.equal(acc.json.data.system, false);
        const r = await A.call('GET', '/api/activity?limit=200');
        assert.equal(r.status, 200, JSON.stringify(r.json));
        const ev = r.json.data.events;
        assert.ok(ev.every(e => e.team_id === teamId), 'only own team');
        assert.ok(!('user_email' in ev[0]), 'team admins do not get emails');
        const guestView = ev.find(e => e.actor_type === 'guest' && e.action === 'page.view');
        assert.ok(guestView, 'guest view of the public tournament is in the team log');
        assert.equal(guestView.path, '/t/:token'); assert.equal(guestView.entity_id, String(tid));
        assert.ok(guestView.ip === null || /\.0$|::$/.test(guestView.ip), `ip shortened: ${guestView.ip}`);
        assert.ok(!ev.some(e => e.path === '/'), 'home-page guest (no team) is not shown to a team admin');
        const playerCreate = ev.find(e => e.action === 'create' && e.entity === 'players' && e.user_name === 'Alice');
        assert.equal(playerCreate.actor_type, 'admin'); assert.equal(playerCreate.user_name, 'Alice');
        assert.ok(ev.some(e => e.action === 'update' && e.entity === 'players' && e.details.columns.includes('level')));
        assert.ok(ev.some(e => e.action === 'delete' && e.entity === 'matches' && e.entity_id === String(matchId)));
        assert.ok(ev.some(e => e.action === 'page.view' && e.entity === 'players' && e.entity_id === String(p1)));
        const bobRequest = ev.find(e => e.action === 'create' && e.entity === 'team_members' && e.user_name === 'Bob');
        assert.equal(bobRequest.actor_type, 'user', 'pending join request is a plain user');
        assert.ok(ev.some(e => e.actor_type === 'admin' && e.action === 'rating.recalculate'));
        const s = r.json.data.summary;
        assert.ok(s.total >= ev.length && s.page_views >= 2 && s.guests >= 1, JSON.stringify(s));
        const guests = await A.call('GET', '/api/activity?actor=guest&kind=view');
        assert.ok(guests.json.data.events.length >= 1 && guests.json.data.events.every(e => e.actor_type === 'guest'));
        assert.equal((await B.call('GET', '/api/activity')).status, 403, 'member (now inactive) is not an admin');
        assert.equal((await B.call('GET', '/api/activity/access')).json.data.allowed, false);
        assert.equal((await session().call('GET', '/api/activity')).status, 401);
        assert.equal((await A.call('GET', '/api/activity?team=none')).status, 403);
        const c = new pgPkg.Client({ connectionString: url });
        await c.connect();
        const leak = await c.query("select count(*)::int n from activity_log where details::text like '%secret%' or coalesce(path, '') like '%' || $1 || '%'", [token]);
        await c.end();
        assert.equal(leak.rows[0].n, 0, 'no passwords or share tokens stored');
    });
    await check('activity: sign-in, failed sign-in, system admin', async () => {
        const A2 = session();
        await A2.call('POST', '/api/auth/login', { email: 'a@x.test', password: 'wrong' });
        await A2.call('POST', '/api/auth/login', { email: 'a@x.test', password: 'secret1' });
        await new Promise(r => setTimeout(r, 300));
        const ev = (await A.call('GET', '/api/activity?kind=auth')).json.data.events;
        assert.equal(ev[0].action, 'auth.login'); assert.equal(ev[0].actor_type, 'admin');
        assert.equal(ev[1].action, 'auth.login_failed'); assert.equal(ev[1].actor_type, 'guest');
        const O = session();
        assert.equal((await O.call('POST', '/api/auth/login', { email: 'old@x.test', password: 'password123' })).status, 200);
        const acc = await O.call('GET', '/api/activity/access');
        assert.equal(acc.json.data.system, true);
        const all = await O.call('GET', '/api/activity?limit=200');
        assert.ok(all.json.data.events.some(e => e.path === '/' && e.team_id === null), 'system admin sees guests without a team');
        assert.ok(all.json.data.events.some(e => e.user_email === 'a@x.test'));
        const none = await O.call('GET', '/api/activity?team=none');
        assert.ok(none.json.data.events.every(e => e.team_id === null));
        sys = O;
    });
    await check('system admin: sees every team and account, others cannot', async () => {
        assert.equal((await sys.call('GET', '/api/system/access')).json.data.system, true);
        assert.equal((await A.call('GET', '/api/system/access')).json.data.system, false);
        assert.equal((await A.call('GET', '/api/system/teams')).status, 403, 'team admin is not a system admin');
        assert.equal((await A.call('GET', '/api/system/users')).status, 403);
        assert.equal((await session().call('GET', '/api/system/teams')).status, 401);
        const D = session();
        await D.call('POST', '/api/auth/signup', { email: 'd@x.test', password: 'secret4', full_name: 'Dan' });
        await D.q({ table: 'teams', action: 'insert', values: { name: 'Other Club', created_by: (await D.call('GET', '/api/auth/me')).json.user.id } });
        const teams = await sys.call('GET', '/api/system/teams');
        assert.equal(teams.status, 200, JSON.stringify(teams.json));
        const mine = teams.json.data.find(t => t.id === teamId);
        assert.ok(mine && mine.members >= 2 && mine.admins === 1 && mine.players >= 1, JSON.stringify(mine));
        assert.ok(teams.json.data.some(t => t.name === 'Other Club'));
        const users = await sys.call('GET', '/api/system/users?q=NEW@');
        assert.equal(users.json.data.users.length, 1);
        assert.equal(users.json.data.users[0].team_id, teamId);
        assert.equal(users.json.data.users[0].role, 'viewer');
        const noTeam = (await sys.call('GET', '/api/system/users?filter=no_team')).json.data.users.map(u => u.email);
        assert.ok(noTeam.includes('c@x.test') && noTeam.includes('old@x.test') && !noTeam.includes('a@x.test'), noTeam.join());
        assert.equal((await sys.call('GET', '/api/system/users?q=old')).json.data.users[0].is_system_admin, true);
    });
    await check('system admin: manages any team through the team routes', async () => {
        const list = await sys.call('GET', `/api/teams/${teamId}/members`);
        assert.equal(list.status, 200, JSON.stringify(list.json));
        const neo = list.json.data.find(m => m.email === 'new@x.test');
        const r = await sys.call('PATCH', `/api/teams/${teamId}/members/${neo.id}`, { role: 'member' });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        assert.equal(r.json.data.role, 'member');
        assert.equal((await sys.call('GET', '/api/teams/00000000-0000-0000-0000-000000000000/members')).status, 404);
    });
    await check('system admin: reset password and lock accounts, logged', async () => {
        const all = (await sys.call('GET', '/api/system/users?limit=500')).json.data.users;
        const id = email => all.find(u => u.email === email).id;
        // Accounts without a team (no team admin can help them)
        const r = await sys.call('POST', `/api/system/users/${id('c@x.test')}/reset-password`);
        assert.equal(r.status, 200, JSON.stringify(r.json));
        assert.ok(r.json.data.temp_password.length >= 8);
        assert.equal((await sys.call('GET', '/api/system/users?q=c@x.test')).json.data.users[0].must_change_password, true);
        assert.equal((await A.call('POST', `/api/system/users/${id('c@x.test')}/reset-password`)).status, 403);
        assert.equal((await sys.call('POST', `/api/system/users/${id('old@x.test')}/reset-password`)).status, 400, 'not yourself');
        // Lock: sessions end, sign-in refused; unlock lifts it
        const neoId = id('new@x.test');
        const N = session();
        const c = new pgPkg.Client({ connectionString: url });
        await c.connect();
        await c.query("update app_users set password_hash = $1, must_change_password = false where email = 'new@x.test'", [(await import('bcryptjs')).default.hashSync('pw-neo-1', 10)]);
        await c.end();
        const lk = await sys.call('POST', `/api/system/users/${neoId}/lock`, { locked: true, reason: 'left the club' });
        assert.equal(lk.status, 200, JSON.stringify(lk.json));
        assert.ok(lk.json.data.locked_at);
        const l = await N.call('POST', '/api/auth/login', { email: 'new@x.test', password: 'pw-neo-1' });
        assert.equal(l.status, 403); assert.equal(l.json.code, 'account_locked');
        const mailsBefore = sentMail.length;
        const pc = new pgPkg.Client({ connectionString: url });
        await pc.connect();
        await pc.query("update password_reset_tokens set created_at = now() - interval '1 hour'");
        await pc.end();
        await session().call('POST', '/api/auth/forgot-password', { email: 'new@x.test' });
        await sleep(400);
        assert.equal(sentMail.length, mailsBefore, 'no reset email for a locked account');
        const team = (await A.call('GET', `/api/teams/${teamId}/members`)).json.data.find(m => m.email === 'new@x.test');
        assert.equal(team.locked, true, 'team admin sees the lock');
        const ul = await sys.call('POST', `/api/system/users/${neoId}/lock`, { locked: false });
        assert.equal(ul.json.data.locked_at, null);
        assert.equal((await sys.call('POST', `/api/system/users/${neoId}/lock`, {})).status, 400);
        await new Promise(r => setTimeout(r, 300));
        const ev = (await sys.call('GET', '/api/activity?kind=admin&limit=200')).json.data.events;
        const actions = ev.map(e => e.action);
        for (const a of ['system.password_reset', 'system.account_lock', 'system.account_unlock', 'team.member_role', 'team.password_reset', 'team.member_add']) {
            assert.ok(actions.includes(a), `${a} logged: ${actions.join()}`);
        }
        const lock = ev.find(e => e.action === 'system.account_lock');
        assert.equal(lock.details.reason, 'left the club'); assert.equal(lock.details.as_system_admin, true);
        assert.equal(lock.team_id, teamId, 'filed under the account\'s team');
        assert.equal(lock.user_email, 'old@x.test');
        const role = ev.find(e => e.action === 'team.member_role');
        assert.equal(role.details.as_system_admin, true); assert.deepEqual(role.details.role, { from: 'viewer', to: 'member' });
        const teamLog = (await A.call('GET', '/api/activity?kind=admin&limit=200')).json.data.events;
        assert.ok(teamLog.some(e => e.action === 'system.account_lock'), 'team admin sees support actions on their team');
        assert.ok(teamLog.every(e => e.team_id === teamId));
    });
    await check('system admin adds an existing account straight into a team', async () => {
        const other = (await sys.call('GET', '/api/system/teams')).json.data.find(t => t.name === 'Other Club');
        // A team admin cannot take someone waiting on another team
        const G = session();
        await G.call('POST', '/api/auth/signup', { email: 'g@x.test', password: 'secret7', full_name: 'Gus' });
        const gId = (await G.call('GET', '/api/auth/me')).json.user.id;
        await G.q({ table: 'team_members', action: 'insert', values: { team_id: other.id, user_id: gId, role: 'member', status: 'pending' } });
        assert.equal((await A.call('POST', `/api/teams/${teamId}/members`, { email: 'g@x.test' })).json.code, 'pending_elsewhere');
        // Someone with a pending request elsewhere: the request is withdrawn
        const E = session();
        await E.call('POST', '/api/auth/signup', { email: 'e@x.test', password: 'secret5', full_name: 'Eve' });
        const eId = (await E.call('GET', '/api/auth/me')).json.user.id;
        await E.q({ table: 'team_members', action: 'insert', values: { team_id: other.id, user_id: eId, role: 'member', status: 'pending' } });
        const add = await sys.call('POST', `/api/teams/${teamId}/members`, { email: 'E@x.test', role: 'viewer' });
        assert.equal(add.status, 200, JSON.stringify(add.json));
        assert.equal(add.json.data.created_account, false);
        assert.equal(add.json.data.temp_password, null, 'keeps their own password');
        assert.equal(add.json.data.member.role, 'viewer');
        assert.equal(add.json.data.member.status, 'approved');
        assert.ok((await E.q({ table: 'players', action: 'select' })).json.data.length >= 1, 'can read the team now');
        const acct = (await sys.call('GET', '/api/system/users?q=e@x.test')).json.data.users[0];
        assert.equal(acct.team_id, teamId);
        assert.ok(!(await sys.call('GET', `/api/teams/${other.id}/members`)).json.data.some(m => m.email === 'e@x.test'), 'other request withdrawn');
        // Already in a team: refused
        assert.equal((await sys.call('POST', `/api/teams/${other.id}/members`, { email: 'e@x.test' })).json.code, 'already_in_team');
        assert.equal((await sys.call('POST', `/api/teams/${teamId}/members`, { email: 'e@x.test' })).json.code, 'already_member');
        assert.equal((await A.call('POST', `/api/teams/${teamId}/members`, { email: 'd@x.test' })).status, 200, 'team admin adds someone in no team');
        await sleep(300);
        const ev = (await sys.call('GET', '/api/activity?kind=admin&limit=50')).json.data.events.find(e => e.action === 'team.member_add' && e.target_email === 'e@x.test');
        assert.ok(ev, 'logged');
        assert.equal(ev.details.existing_account, true); assert.equal(ev.details.withdrawn_requests, 1); assert.equal(ev.details.as_system_admin, true);
    });
    await check('system admin moves someone to another team', async () => {
        const other = (await sys.call('GET', '/api/system/teams')).json.data.find(t => t.name === 'Other Club');
        assert.equal((await A.call('POST', `/api/teams/${teamId}/members`, { email: 'e@x.test', move: true })).json.code, 'already_member');
        const mv = await sys.call('POST', `/api/teams/${other.id}/members`, { email: 'e@x.test', role: 'admin', move: true });
        assert.equal(mv.status, 200, JSON.stringify(mv.json));
        assert.equal(mv.json.data.member.team_id, other.id);
        assert.equal(mv.json.data.member.awaiting_sign_in, false);
        const acct = (await sys.call('GET', '/api/system/users?q=e@x.test')).json.data.users[0];
        assert.equal(acct.team_id, other.id); assert.equal(acct.role, 'admin');
        assert.ok(!(await A.call('GET', `/api/teams/${teamId}/members`)).json.data.some(m => m.email === 'e@x.test'), 'gone from the old team');
        await sleep(300);
        const ev = (await sys.call('GET', '/api/activity?kind=admin&limit=50')).json.data.events.find(e => e.action === 'team.member_move');
        assert.equal(ev.details.from_team_id, teamId); assert.equal(ev.team_id, other.id); assert.equal(ev.details.as_system_admin, true);
    });
    await check('system admin who is also admin of the team adds an existing account from their own team page', async () => {
        // sys (old@x.test) joins Other Club as its admin, then adds a loner from that team's own page
        const other = (await sys.call('GET', '/api/system/teams')).json.data.find(t => t.name === 'Other Club');
        const me = (await sys.call('GET', '/api/auth/me')).json.user.id;
        const join = await sys.call('POST', `/api/teams/${other.id}/members`, { email: 'old@x.test', role: 'admin' });
        assert.equal(join.status, 200, JSON.stringify(join.json));
        assert.equal(join.json.data.member.user_id, me);
        const F = session();
        await F.call('POST', '/api/auth/signup', { email: 'f@x.test', password: 'secret6', full_name: 'Fay' });
        const add = await sys.call('POST', `/api/teams/${other.id}/members`, { email: 'f@x.test', role: 'member' });
        assert.equal(add.status, 200, JSON.stringify(add.json));
        assert.equal(add.json.data.member.status, 'approved');
    });
    await check('player profile: record, form, head-to-head, rating, link and public page', async () => {
        const C = session('203.0.113.7'), D = session('203.0.113.7');
        const cs = await C.call('POST', '/api/auth/signup', { email: 'cat@x.test', password: 'secret7', full_name: 'Cat' });
        assert.equal(cs.status, 200, JSON.stringify(cs.json));
        const cId = (await C.call('GET', '/api/auth/me')).json.user.id;
        const team = (await C.q({ table: 'teams', action: 'insert', values: { name: 'Profile Club', created_by: cId }, returning: true, single: 'one' })).json.data.id;
        await C.q({ table: 'team_members', action: 'insert', values: { team_id: team, user_id: cId, role: 'admin', status: 'approved' } });
        const mk = async name => (await C.q({ table: 'players', action: 'insert', values: { full_name: name, team_id: team, gender: 'female', notes: 'secret note' }, returning: true, single: 'one' })).json.data.player_id;
        const me = await mk('Me'), rival = await mk('Rival'), partner = await mk('Partner');
        const match = async (date, values, people, sets) => {
            const id = (await C.q({ table: 'matches', action: 'insert', values: { match_date: date, team_id: team, surface: 'hard', status: 'completed', ...values }, returning: true, single: 'one' })).json.data.match_id;
            await C.q({ table: 'match_players', action: 'insert', values: people.map(([pid, name, side]) => ({ match_id: id, player_id: pid, display_name: name, side, role: 'player' })) });
            if (sets.length) await C.q({ table: 'sets', action: 'insert', values: sets.map(([a, b], i) => ({ match_id: id, set_number: i + 1, games_side_a: a, games_side_b: b })) });
            return id;
        };
        const m1 = await match('2026-11-01', { format: 'singles', final_result: 'win' }, [[me, 'Me', 'A'], [rival, 'Rival', 'B']], [[6, 4], [6, 3]]);
        await match('2026-11-08', { format: 'singles', final_result: 'win' }, [[rival, 'Rival', 'A'], [me, 'Me', 'B']], [[6, 2], [6, 4]]);
        await match('2026-11-15', { format: 'doubles' }, [[rival, 'Rival', 'A'], [null, 'Guest Gus', 'A'], [me, 'Me', 'B'], [partner, 'Partner', 'B']], [[3, 6], [4, 6]]);
        await match('2026-11-20', { format: 'singles', status: 'scheduled' }, [[me, 'Me', 'A'], [rival, 'Rival', 'B']], []);
        await setRatings(team, [
            { player_id: me, match_id: m1, seq: 1, kind: 'match', event_date: '2026-11-01', result: 'win', format: 'singles', rating_before: 1000, rating_after: 1016, delta: 16 },
            { player_id: rival, match_id: m1, seq: 2, kind: 'match', event_date: '2026-11-01', result: 'loss', format: 'singles', rating_before: 1000, rating_after: 1030, delta: 30 },
            { player_id: me, match_id: null, seq: 3, kind: 'match', event_date: '2026-11-15', result: 'win', format: 'doubles', rating_before: 1016, rating_after: 1040, delta: 24 },
        ]);

        assert.equal((await session().call("GET", `/api/players/${me}/profile`)).status, 401);
        assert.equal((await A.call('GET', `/api/players/${me}/profile`)).status, 404, 'other team cannot see it');
        const r = await C.call('GET', `/api/players/${me}/profile`);
        assert.equal(r.status, 200, JSON.stringify(r.json));
        const p = r.json.data;
        assert.equal(p.summary.played, 3); assert.equal(p.summary.wins, 2); assert.equal(p.summary.losses, 1);
        assert.equal(p.summary.winRate, 67);
        assert.deepEqual(p.summary.form, ['W', 'L', 'W']);
        assert.deepEqual(p.summary.currentStreak, { result: 'win', count: 1 });
        assert.deepEqual(p.summary.doubles, { played: 1, wins: 1, losses: 0, winRate: 100 });
        assert.equal(p.matches[1].score, '2-6 4-6', 'score from the player side');
        assert.equal(p.matches[0].score, '6-3 6-4');
        assert.equal(p.summary.setsWon, 4); assert.equal(p.summary.setsLost, 2);
        assert.equal(p.summary.opponents[0].name, 'Rival'); assert.equal(p.summary.opponents[0].played, 3); assert.equal(p.summary.opponents[0].wins, 2);
        assert.ok(p.summary.opponents.some(o => o.name === 'Guest Gus' && o.player_id === null));
        assert.equal(p.summary.partners[0].name, 'Partner');
        assert.equal(p.rating.current, 1040); assert.equal(p.rating.rank, 1); assert.equal(p.rating.rankedPlayers, 2); assert.equal(p.rating.history.length, 2);
        assert.equal(p.canManageLink, true); assert.equal(p.isMe, false); assert.equal(p.link, null);

        // D joins as a member
        await D.call('POST', '/api/auth/signup', { email: 'dan@x.test', password: 'secret8', full_name: 'Dan' });
        const dId = (await D.call('GET', '/api/auth/me')).json.user.id;
        assert.equal((await D.call('GET', `/api/players/${me}/profile`)).status, 404, 'not a member yet');
        const req = await D.q({ table: 'team_members', action: 'insert', values: { team_id: team, user_id: dId, role: 'member', status: 'pending' }, returning: true, single: 'one' });
        assert.equal(req.status, 200, JSON.stringify(req.json) + dId);
        assert.equal((await C.call('PATCH', `/api/teams/${team}/members/${req.json.data.id}`, { status: 'approved' })).status, 200);

        // claim, link, protections
        assert.equal((await D.call('POST', `/api/players/${rival}/claim`)).status, 200);
        assert.equal((await D.call('POST', `/api/players/${me}/claim`)).status, 409, 'already linked to Rival');
        assert.equal((await D.call('GET', `/api/teams/${team}/my-player`)).json.data.player_id, rival);
        assert.equal((await C.call('POST', `/api/players/${me}/link`, { user_id: dId })).json.code, 'already_linked');
        assert.equal((await D.call('POST', `/api/players/${partner}/link`, { user_id: dId })).status, 403, 'members cannot link');
        assert.equal((await C.call('POST', `/api/players/${rival}/claim`)).status, 409, 'taken by D');
        assert.equal((await C.call('POST', `/api/players/${me}/link`, { user_id: (await A.call('GET', '/api/auth/me')).json.user.id })).json.code, 'not_member');
        assert.equal((await C.call('POST', `/api/players/${me}/claim`)).status, 200);
        assert.equal((await C.call('GET', `/api/teams/${team}/my-player`)).json.data.player_id, me);
        // raw writes cannot change the link or the public token
        await C.q({ table: 'players', action: 'update', values: { user_id: dId, public_token: crypto.randomUUID(), level: '3.5' }, filters: [{ column: 'player_id', op: 'eq', value: me }] });
        const raw = (await C.q({ table: 'players', action: 'select', select: 'user_id, public_token, level', filters: [{ column: 'player_id', op: 'eq', value: me }], single: 'one' })).json.data;
        assert.equal(raw.user_id, cId); assert.equal(raw.public_token, null); assert.equal(raw.level, '3.5');
        const ins = await D.q({ table: 'players', action: 'insert', values: { full_name: 'Sneaky', team_id: team, user_id: cId }, returning: true, select: 'user_id', single: 'one' });
        assert.equal(ins.json.data.user_id, null);
        const dView = (await D.call('GET', `/api/players/${rival}/profile`)).json.data;
        assert.equal(dView.isMe, true); assert.equal(dView.canShare, true); assert.equal(dView.canManageLink, false);
        assert.equal((await D.call('POST', `/api/players/${rival}/link`, { user_id: null })).status, 200, 'self unlink');
        assert.equal((await D.call('GET', `/api/teams/${team}/my-player`)).json.data, null);

        // public page
        assert.equal((await D.call('POST', `/api/players/${me}/share`, { enabled: true })).status, 403);
        const tok = (await C.call('POST', `/api/players/${me}/share`, { enabled: true })).json.data.public_token;
        assert.match(tok, /^[0-9a-f-]{36}$/);
        assert.equal((await C.call('POST', `/api/players/${me}/share`, { enabled: true })).json.data.public_token, tok, 'same link when shared again');
        const pub = (await anon.call('GET', `/api/public/players/${tok}`)).json.data;
        assert.equal(pub.player.full_name, 'Me'); assert.equal(pub.summary.wins, 2); assert.equal(pub.player.team_name, 'Profile Club');
        assert.equal(pub.player.gender, undefined); assert.equal(pub.player.notes, undefined); assert.equal(pub.link, undefined);
        const meta = await (await fetch(`${API}/api/share/meta/p/${tok}`)).text();
        assert.match(meta, /<title>Me · TennisTrack<\/title>/);
        assert.match(meta, /2 wins, 1 losses \(67% win rate\)/);
        const img = await fetch(meta.match(/property="og:image" content="http:\/\/app\.test([^"]+)"/)[1].replace(/^/, API));
        assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/png');
        assert.ok((await img.arrayBuffer()).byteLength > 5000);
        await C.call('POST', `/api/players/${me}/share`, { enabled: false });
        assert.equal((await anon.call('GET', `/api/public/players/${tok}`)).json.data, null);
        assert.equal((await fetch(`${API}/api/share/meta/p/${tok}`)).status, 404);
    });
    await check('upsert cannot take over or change another team\'s rows', async () => {
        const V = session('10.8.0.1'), M = session('10.8.0.2');
        const own = async (s, email, name) => {
            const id = (await s.call('POST', '/api/auth/signup', { email, password: 'secret8', full_name: name })).json.user.id;
            const team = (await s.q({ table: 'teams', action: 'insert', values: { name, created_by: id }, returning: true, single: 'one' })).json.data.id;
            await s.q({ table: 'team_members', action: 'insert', values: { team_id: team, user_id: id, role: 'admin', status: 'approved' } });
            return { id, team };
        };
        const v = await own(V, 'victim@x.test', 'Victim Club');
        const m = await own(M, 'mallory@x.test', 'Mallory Club');
        const add = async (s, table, values) => {
            const r = await s.q({ table, action: 'insert', values, returning: true, single: 'one' });
            assert.equal(r.status, 200, JSON.stringify(r.json));
            return r.json.data;
        };
        const player = (await add(V, 'players', { full_name: 'Vic', team_id: v.team })).player_id;
        const match = (await add(V, 'matches', { match_date: '2026-12-01', team_id: v.team, score_line: '6-0' })).match_id;
        const mp = (await add(V, 'match_players', { match_id: match, player_id: player, display_name: 'Vic', side: 'A', role: 'player' })).match_player_id;
        const set = (await add(V, 'sets', { match_id: match, set_number: 1, games_side_a: 6, games_side_b: 0 })).set_id;
        const mMatch = (await add(M, 'matches', { match_date: '2026-12-01', team_id: m.team })).match_id;

        for (const [table, values] of [
            ['players', { player_id: player, team_id: m.team, full_name: 'Stolen' }],
            ['matches', { match_id: match, team_id: m.team, match_date: '2026-12-01', score_line: '0-6' }],
            ['teams', { id: v.team, name: 'Renamed', created_by: m.id }],
            ['sets', { set_id: set, match_id: mMatch, set_number: 1, games_side_a: 0 }],
            ['match_players', { match_player_id: mp, match_id: mMatch, display_name: 'X', side: 'A', role: 'player' }],
        ]) {
            const r = await M.q({ table, action: 'upsert', values });
            assert.equal(r.status, 403, `${table}: ${JSON.stringify(r.json)}`);
        }
        // One bad row undoes the whole call
        const mixed = await M.q({ table: 'players', action: 'upsert', values: [{ player_id: 990001, team_id: m.team, full_name: 'New' }, { player_id: player, team_id: m.team, full_name: 'Stolen' }] });
        assert.equal(mixed.status, 403);
        assert.equal((await M.q({ table: 'players', action: 'select', select: 'player_id' })).json.data.length, 0);

        const seen = async (table, select) => (await V.q({ table, action: 'select', select, filters: table === 'teams' ? [{ column: 'id', op: 'eq', value: v.team }] : [] })).json.data;
        assert.deepEqual(await seen('players', 'full_name'), [{ full_name: 'Vic' }]);
        assert.deepEqual(await seen('matches', 'score_line'), [{ score_line: '6-0' }]);
        assert.deepEqual(await seen('teams', 'name'), [{ name: 'Victim Club' }]);
        assert.deepEqual(await seen('sets', 'games_side_a'), [{ games_side_a: 6 }]);

        // Your own rows still upsert: a new one, then a change to it
        for (const aces of [1, 2]) {
            const r = await V.q({ table: 'set_player_tech_stats', action: 'upsert', onConflict: 'set_id,match_player_id', values: { set_id: set, match_player_id: mp, aces } });
            assert.equal(r.status, 200, JSON.stringify(r.json));
        }
        assert.deepEqual(await seen('set_player_tech_stats', 'aces'), [{ aces: 2 }]);
    });
    await check('sign-in attempts are limited per address and per account', async () => {
        const login = (email, password, headers) => fetch(`${API}/api/auth/login`, {
            method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ email, password }),
        }).then(r => r.status);
        // Behind Cloudflare, a made-up X-Forwarded-For does not give a fresh allowance
        const spoofed = [];
        for (let i = 0; i < 12; i++) spoofed.push(await login(`nobody${i}@x.test`, 'wrong', { 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': `198.51.100.${i}` }));
        assert.deepEqual(spoofed, [...Array(10).fill(400), 429, 429]);
        // Addresses in one IPv6 /64 count together
        const v6 = [];
        for (let i = 0; i < 11; i++) v6.push(await login(`nobody${i}@x.test`, 'wrong', { 'cf-connecting-ip': `2001:db8:0:1::${i + 1}` }));
        assert.equal(v6[10], 429);
        // Guessing one account from many addresses stops after 20 tries, even with the right password
        const many = [];
        for (let i = 0; i < 21; i++) many.push(await login('victim@x.test', 'wrong', { 'cf-connecting-ip': `192.0.2.${i}` }));
        assert.deepEqual(many, [...Array(20).fill(400), 429]);
        assert.equal(await login('Victim@x.test', 'secret8', { 'cf-connecting-ip': '192.0.2.99' }), 429);
        assert.equal(await login('mallory@x.test', 'secret8', { 'cf-connecting-ip': '192.0.2.99' }), 200, 'other accounts are not affected');
    });
    await check('logout', async () => {
        await A.call('POST', '/api/auth/logout');
        assert.equal((await A.call('GET', '/api/auth/me')).json.user, null);
    });
}

try { await main(); }
catch (e) { failures++; console.error(e); }
finally {
    server?.kill();
    fakeResend.close();
    console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
    process.exit(failures ? 1 : 0);
}
