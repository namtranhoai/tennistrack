/**
 * Periodic summaries by email: weekly (Monday), monthly (1st) and the year in
 * review (1 January), each about the period that just ended.
 *
 * Safe to restart and to run on more than one API process:
 *  - scheduleDigests() inserts one digest_runs row per person and period; the
 *    unique (user_id, period, period_key) key means a second insert does nothing.
 *  - sendDueDigests() claims rows one at a time (for update skip locked), and
 *    sends with a Resend idempotency key, so a retry after a crash is not a
 *    second email.
 *  - Runs are only created in the first days of a period, so turning the
 *    feature on mid-year does not send last year's review.
 */
import { pool } from './db.js';
import { mailEnabled, sendMail } from './mail.js';
import { appUrl, prefsFor, unsubscribeUrl, type NotificationType } from './notify.js';
import { badge, esc, frame, rowsTable, sectionTitle, statCells } from './emailLayout.js';
import { addDays, isoWeekKey, localParts, shortDate, teamStandings, TIME_ZONE, type PlayerResult } from './notifyData.js';
import { loadPlayerMatches, summarizePlayerMatches, type PlayerMatch } from './playerStats.js';

/** Matches from the player profile's stats module, oldest first, in the summary's shape. */
function toResults(matches: PlayerMatch[]): PlayerResult[] {
    return [...matches].reverse().map(m => ({
        match_id: m.match_id,
        match_date: m.date,
        result: m.result,
        score: m.score ?? '',
        opponents: m.opponents.map(o => o.name),
        partners: m.partners.map(p => p.name),
        tournament_name: m.tournament?.name ?? null,
        tournament_id: m.tournament?.id ?? null,
    }));
}

export type Period = 'week' | 'month' | 'year';
export const PERIOD_TYPE: Record<Period, NotificationType> = { week: 'digest_weekly', month: 'digest_monthly', year: 'digest_yearly' };

const DIGEST_HOUR = Number(process.env.DIGEST_HOUR ?? 8);
/** How many days into a period a missed run may still be created. */
const GRACE_OVERRIDE = process.env.DIGEST_GRACE_DAYS ? Number(process.env.DIGEST_GRACE_DAYS) : null;
const GRACE_DAYS: Record<Period, number> = { week: GRACE_OVERRIDE ?? 2, month: GRACE_OVERRIDE ?? 3, year: GRACE_OVERRIDE ?? 7 };

export interface PeriodWindow {
    period: Period;
    key: string;
    from: string;
    to: string;
    /** Day the run became due (local date). */
    dueDate: string;
}

/** The period that ended most recently, as of `now` in TIME_ZONE. */
export function lastPeriod(period: Period, now = new Date()): PeriodWindow {
    const { date } = localParts(now);
    const [y, m] = date.split('-').map(Number);
    if (period === 'week') {
        const { weekday } = localParts(now);
        const monday = addDays(date, 1 - weekday);
        const from = addDays(monday, -7);
        return { period, key: isoWeekKey(from), from, to: addDays(monday, -1), dueDate: monday };
    }
    if (period === 'month') {
        const first = `${y}-${String(m).padStart(2, '0')}-01`;
        const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
        return { period, key: prev.slice(0, 7), from: prev, to: addDays(first, -1), dueDate: first };
    }
    return { period, key: String(y - 1), from: `${y - 1}-01-01`, to: `${y - 1}-12-31`, dueDate: `${y}-01-01` };
}

/** The period so far (for previews): last 7 days, last 30 days, or this year. */
export function currentWindow(period: Period, now = new Date()): PeriodWindow {
    const { date } = localParts(now);
    const from = period === 'week' ? addDays(date, -6) : period === 'month' ? addDays(date, -29) : `${date.slice(0, 4)}-01-01`;
    return { period, key: 'preview', from, to: date, dueDate: date };
}

function isDue(w: PeriodWindow, now: Date): boolean {
    const local = localParts(now);
    if (local.date === w.dueDate) return local.hour >= DIGEST_HOUR;
    return local.date > w.dueDate && local.date <= addDays(w.dueDate, GRACE_DAYS[w.period]);
}

/** Creates the runs that are due. Returns how many were added. */
export async function scheduleDigests(now = new Date()): Promise<number> {
    if (!mailEnabled()) return 0;
    let added = 0;
    for (const period of ['week', 'month', 'year'] as Period[]) {
        const w = lastPeriod(period, now);
        if (!isDue(w, now)) continue;
        const { rows } = await pool.query(
            `select distinct u.id from app_users u
             join team_members tm on tm.user_id = u.id and tm.status = 'approved' and coalesce(tm.is_active, true)
             where u.locked_at is null
               and not exists (select 1 from digest_runs d where d.user_id = u.id and d.period = $1 and d.period_key = $2)`,
            [period, w.key]
        );
        const prefs = await prefsFor(rows.map(r => r.id), PERIOD_TYPE[period]);
        const wanted = rows.map(r => r.id as string).filter(id => prefs.get(id)?.email);
        if (!wanted.length) continue;
        const res = await pool.query(
            `insert into digest_runs (user_id, period, period_key)
             select unnest($1::uuid[]), $2, $3 on conflict (user_id, period, period_key) do nothing`,
            [wanted, period, w.key]
        );
        added += res.rowCount ?? 0;
    }
    return added;
}

// ---------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------
export interface DigestData {
    userName: string;
    email: string;
    teamName: string;
    window: PeriodWindow;
    player: { player_id: number; name: string } | null;
    results: PlayerResult[];
    rating: { start: number | null; end: number | null; rank: number | null; total: number };
    upcoming: { id: number; name: string; event_date: string; location: string | null; entered: boolean }[];
    team: { matches: number; topMover: { name: string; delta: number } | null; leaders: { name: string; rating: number; rank: number }[] };
    year: { tournaments: number; topOpponent: { name: string; count: number } | null; bestStreak: number } | null;
}

export async function digestData(userId: string, w: PeriodWindow): Promise<DigestData | null> {
    const { rows: who } = await pool.query(
        `select coalesce(nullif(u.full_name, ''), split_part(u.email::text, '@', 1)) as name, u.email, tm.team_id, t.name as team_name
         from app_users u join team_members tm on tm.user_id = u.id and tm.status = 'approved' and coalesce(tm.is_active, true)
         join teams t on t.id = tm.team_id where u.id = $1 order by tm.created_at limit 1`,
        [userId]
    );
    if (!who[0]) return null;
    const teamId = who[0].team_id as string;
    const { rows: pl } = await pool.query('select player_id, full_name from players where team_id = $1 and user_id = $2 limit 1', [teamId, userId]);
    const player = pl[0] ? { player_id: Number(pl[0].player_id), name: pl[0].full_name as string } : null;

    const standings = await teamStandings(teamId);
    let results: PlayerResult[] = [];
    let matches: PlayerMatch[] = [];
    let rating: DigestData['rating'] = { start: null, end: null, rank: null, total: standings.length };
    if (player) {
        // (its "to" is exclusive)
        matches = await loadPlayerMatches(teamId, player.player_id, { from: w.from, to: addDays(w.to, 1) });
        results = toResults(matches);
        const { rows: r } = await pool.query(
            `select (select rating_after::float8 from rating_history where team_id = $1 and player_id = $2 and event_date < $3::date order by seq desc limit 1) as before,
                    (select rating_before::float8 from rating_history where team_id = $1 and player_id = $2 and event_date >= $3::date order by seq limit 1) as first_in,
                    (select rating_after::float8 from rating_history where team_id = $1 and player_id = $2 and event_date <= $4::date order by seq desc limit 1) as end`,
            [teamId, player.player_id, w.from, w.to]
        );
        rating = {
            start: r[0].before ?? r[0].first_in ?? null,
            end: r[0].end ?? null,
            rank: standings.find(s => s.player_id === player.player_id)?.rank ?? null,
            total: standings.length,
        };
    }

    const today = localParts().date;
    const { rows: up } = await pool.query(
        `select t.id, t.name, to_char(t.event_date, 'YYYY-MM-DD') as event_date, t.location,
                exists (select 1 from tournament_pairs p where p.tournament_id = t.id and p.status = 'confirmed' and $3::bigint in (p.player1_id, p.player2_id)) as entered
         from tournaments t where t.team_id = $1 and t.status <> 'completed' and t.event_date between $2::date and $2::date + 14
         order by t.event_date, t.id limit 5`,
        [teamId, today, player?.player_id ?? null]
    );

    const { rows: tm } = await pool.query(
        "select count(*)::int as n from matches where team_id = $1 and status = 'completed' and match_date between $2::date and $3::date",
        [teamId, w.from, w.to]
    );
    const { rows: mover } = await pool.query(
        `select p.full_name as name, sum(h.delta)::float8 as delta from rating_history h join players p on p.player_id = h.player_id
         where h.team_id = $1 and h.kind = 'match' and h.event_date between $2::date and $3::date
         group by p.player_id, p.full_name having sum(h.delta) > 0 order by sum(h.delta) desc limit 1`,
        [teamId, w.from, w.to]
    );

    let year: DigestData['year'] = null;
    if (w.period === 'year' && player) {
        const summary = summarizePlayerMatches(matches);
        const top = summary.opponents[0];
        year = {
            tournaments: new Set(results.map(r => r.tournament_id).filter(Boolean)).size,
            topOpponent: top ? { name: top.name, count: top.played } : null,
            bestStreak: summary.longestWinStreak,
        };
    }

    return {
        userName: who[0].name,
        email: who[0].email,
        teamName: who[0].team_name,
        window: w,
        player,
        results,
        rating,
        upcoming: up.map(u => ({ ...u, id: Number(u.id) })),
        team: {
            matches: tm[0].n,
            topMover: mover[0] ? { name: mover[0].name, delta: mover[0].delta } : null,
            leaders: standings.slice(0, 3).map(s => ({ name: s.name, rating: s.rating, rank: s.rank })),
        },
        year,
    };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function periodName(w: PeriodWindow): string {
    if (w.period === 'week') return `week of ${shortDate(w.from)}`;
    if (w.period === 'month') return w.key === 'preview' ? 'last 30 days' : `${MONTHS[Number(w.from.slice(5, 7)) - 1]} ${w.from.slice(0, 4)}`;
    return w.from.slice(0, 4);
}

export function isEmpty(d: DigestData): boolean {
    return d.results.length === 0 && d.team.matches === 0 && d.upcoming.length === 0;
}

export function renderDigest(d: DigestData, userId: string): { subject: string; html: string; text: string } {
    const w = d.window;
    const wins = d.results.filter(r => r.result === 'win').length;
    const losses = d.results.length - wins;
    const app = appUrl();
    const link = (path: string) => `${app}${path}`;
    const first = d.userName;
    const delta = d.rating.start != null && d.rating.end != null ? d.rating.end - d.rating.start : null;

    const subject =
        w.period === 'year'
            ? `Your ${w.from.slice(0, 4)} on court`
            : d.results.length
              ? `Your ${w.period === 'week' ? 'week' : 'month'} on court: ${wins} win${wins === 1 ? '' : 's'}, ${losses} loss${losses === 1 ? '' : 'es'}`
              : `${w.period === 'week' ? 'This week' : 'This month'} at ${d.teamName}`;
    const heading = w.period === 'year' ? `${first}, here's your ${w.from.slice(0, 4)}` : `Hi ${first}, your ${periodName(w)}`;

    let body = '';
    const text: string[] = [heading, ''];
    if (d.player) {
        if (d.results.length) {
            const rate = Math.round((wins / d.results.length) * 100);
            body += statCells([
                { label: 'Matches', value: String(d.results.length) },
                { label: 'Won', value: `${wins}`, tone: null },
                { label: 'Win rate', value: `${rate}%` },
                ...(delta != null ? [{ label: 'Elo', value: `${delta >= 0 ? '+' : ''}${delta.toFixed(0)}`, tone: (delta >= 0 ? 'up' : 'down') as 'up' | 'down' }] : []),
            ]);
            text.push(`${d.results.length} matches, ${wins} won (${rate}%)${delta != null ? `, Elo ${delta >= 0 ? '+' : ''}${delta.toFixed(0)}` : ''}.`);
        } else {
            body += `<p style="margin:8px 0">No matches for you in this ${w.period === 'year' ? 'year' : w.period}. Time to book a court?</p>`;
            text.push('No matches for you in this period.');
        }
        if (d.rating.rank != null) {
            const endElo = d.rating.end != null && w.key !== 'preview' ? `Elo <strong>${d.rating.end.toFixed(0)}</strong> at the end of the ${w.period}. ` : '';
            body += `<p style="margin:10px 0 0">${endElo}Today you're <strong>#${d.rating.rank}</strong> of ${d.rating.total} in the ${esc(d.teamName)} ranking.</p>`;
            text.push(`Ranking: #${d.rating.rank} of ${d.rating.total}.`);
        }
        if (d.year) {
            const bits = [
                `${d.year.tournaments} tournament${d.year.tournaments === 1 ? '' : 's'} played`,
                d.year.bestStreak > 1 ? `best run: ${d.year.bestStreak} wins in a row` : null,
                d.year.topOpponent ? `most played against: ${d.year.topOpponent.name} (${d.year.topOpponent.count}×)` : null,
            ].filter(Boolean);
            body += `<p style="margin:10px 0 0">${bits.map(b => esc(b)).join(' · ')}</p>`;
            text.push(bits.join(' · '));
        }
        if (d.results.length) {
            const list = [...d.results].reverse().slice(0, w.period === 'week' ? 8 : 10);
            body += sectionTitle(w.period === 'year' ? 'Latest matches' : 'Your matches');
            body += rowsTable(
                list.map(r => [
                    badge(r.result),
                    `<a href="${esc(link(`/dashboard/matches/${r.match_id}`))}" style="color:#111827;text-decoration:none"><strong>${esc(r.score)}</strong> vs ${esc(r.opponents.join(' / '))}</a>${r.tournament_name ? `<br><span style="font-size:12px;color:#6b7280">${esc(r.tournament_name)}</span>` : ''}`,
                    esc(shortDate(r.match_date)),
                ])
            );
            text.push('', ...list.map(r => `${r.result === 'win' ? 'W' : 'L'} ${r.score} vs ${r.opponents.join(' / ')} (${r.match_date})`));
            if (d.results.length > list.length) body += `<p style="font-size:13px;color:#6b7280;margin:6px 0 0">and ${d.results.length - list.length} more.</p>`;
        }
    } else {
        body += `<p style="margin:8px 0;padding:12px;background:#fef9c3;border-radius:10px;font-size:14px">Your account isn't linked to a player yet, so we can't show your own results. Open <a href="${esc(link('/dashboard/me'))}" style="color:#132d24">My Profile</a>, find your name and tap <strong>“This is me”</strong>, or ask a team admin to link you.</p>`;
        text.push(`Your account isn't linked to a player yet. Open My Profile (${link('/dashboard/me')}), find your name and choose "This is me", or ask a team admin.`);
    }

    if (d.upcoming.length) {
        body += sectionTitle('Coming up');
        body += rowsTable(
            d.upcoming.map(t => [
                `<a href="${esc(link(`/dashboard/tournaments/${t.id}`))}" style="color:#111827;text-decoration:none"><strong>${esc(t.name)}</strong></a>${t.entered ? ' <span style="font-size:11px;background:#a3cf08;color:#132d24;border-radius:6px;padding:1px 6px;font-weight:700">YOU\'RE IN</span>' : ''}${t.location ? `<br><span style="font-size:12px;color:#6b7280">${esc(t.location)}</span>` : ''}`,
                esc(shortDate(t.event_date)),
            ])
        );
        text.push('', 'Coming up:', ...d.upcoming.map(t => `- ${t.name}, ${t.event_date}${t.entered ? " (you're in)" : ''}`));
    }

    body += sectionTitle(`Around ${d.teamName}`);
    const teamBits: string[] = [`<strong>${d.team.matches}</strong> match${d.team.matches === 1 ? '' : 'es'} played`];
    if (d.team.topMover) teamBits.push(`biggest climber: <strong>${esc(d.team.topMover.name)}</strong> (+${d.team.topMover.delta.toFixed(0)} Elo)`);
    body += `<p style="margin:0 0 8px">${teamBits.join(' · ')}</p>`;
    text.push('', `${d.teamName}: ${d.team.matches} matches played${d.team.topMover ? `, biggest climber ${d.team.topMover.name} (+${d.team.topMover.delta.toFixed(0)})` : ''}.`);
    if (d.team.leaders.length) {
        body += rowsTable(d.team.leaders.map(l => [`<strong>#${l.rank}</strong>`, esc(l.name), `${l.rating.toFixed(0)}`]));
        text.push(...d.team.leaders.map(l => `#${l.rank} ${l.name} ${l.rating.toFixed(0)}`));
    }

    const type = PERIOD_TYPE[w.period];
    const unsub = unsubscribeUrl(userId, type);
    const label = w.period === 'week' ? 'weekly summary' : w.period === 'month' ? 'monthly summary' : 'year in review';
    const html = frame({
        preheader: d.results.length ? `${wins}-${losses} ${w.period === 'year' ? 'this year' : `this ${w.period}`} · ${d.upcoming.length} coming up` : `What happened at ${d.teamName}`,
        heading,
        bodyHtml: body,
        button: { label: d.player ? 'See your profile' : 'Open TennisTrack', url: link(d.player ? `/dashboard/players/${d.player.player_id}` : '/dashboard') },
        footerReason: `You get the ${label} because it is turned on for ${d.email}.`,
        unsubscribeUrl: unsub,
        settingsUrl: link('/dashboard/settings/notifications'),
    });
    text.push('', `Open: ${link('/dashboard')}`, `Unsubscribe: ${unsub}`);
    return { subject, html, text: text.join('\n') };
}

// ---------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------
const MAX_ATTEMPTS = 4;
const RETRY_SECONDS = Number(process.env.NOTIFY_RETRY_SECONDS || 60);

/** Sends up to `max` due summaries. Returns how many were handled. */
export async function sendDueDigests(max = 40, log: { error: (o: unknown, m: string) => void } = console): Promise<number> {
    if (!mailEnabled()) return 0;
    // A run stuck in "sending" (the process stopped mid-send) is tried again: the
    // idempotency key stops Resend from delivering it twice within 24 hours.
    await pool.query(
        `update digest_runs set status = 'pending' where status = 'sending' and tried_at < now() - interval '15 minutes'
         and attempts < ${MAX_ATTEMPTS}`
    );
    let handled = 0;
    for (; handled < max; handled++) {
        const client = await pool.connect();
        let run: { id: number; user_id: string; period: Period; period_key: string } | undefined;
        try {
            await client.query('begin');
            const { rows } = await client.query(
                `select id, user_id, period, period_key from digest_runs where status = 'pending'
                   and (tried_at is null or tried_at < now() - make_interval(secs => $1 * attempts))
                 order by created_at, id limit 1 for update skip locked`,
                [RETRY_SECONDS]
            );
            run = rows[0];
            if (run) await client.query("update digest_runs set status = 'sending', tried_at = now(), attempts = attempts + 1 where id = $1", [run.id]);
            await client.query('commit');
        } catch (err) {
            await client.query('rollback').catch(() => {});
            throw err;
        } finally {
            client.release();
        }
        if (!run) break;
        try {
            const prefs = await prefsFor([run.user_id], PERIOD_TYPE[run.period]);
            const { rows: u } = await pool.query('select locked_at from app_users where id = $1', [run.user_id]);
            const w = lastPeriodFromKey(run.period, run.period_key);
            const data = prefs.get(run.user_id)?.email && u[0] && !u[0].locked_at ? await digestData(run.user_id, w) : null;
            if (!data || isEmpty(data)) {
                await pool.query("update digest_runs set status = 'skipped' where id = $1", [run.id]);
                continue;
            }
            const mail = renderDigest(data, run.user_id);
            const unsub = unsubscribeUrl(run.user_id, PERIOD_TYPE[run.period]);
            await sendMail({
                to: data.email,
                ...mail,
                idempotencyKey: `digest-${run.id}`,
                headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
            });
            await pool.query("update digest_runs set status = 'sent', sent_at = now(), error = null where id = $1", [run.id]);
        } catch (err) {
            log.error({ err, run: run.id }, 'summary email failed');
            await pool.query(
                `update digest_runs set status = case when attempts >= ${MAX_ATTEMPTS} then 'failed' else 'pending' end, error = $2 where id = $1`,
                [run.id, String((err as Error).message).slice(0, 500)]
            );
            break; // Resend may be down or rate limiting: try the rest next tick.
        }
    }
    return handled;
}

/** Rebuilds a period window from its key ("2026-W50", "2026-11", "2026"). */
export function lastPeriodFromKey(period: Period, key: string): PeriodWindow {
    if (period === 'year') return { period, key, from: `${key}-01-01`, to: `${key}-12-31`, dueDate: `${Number(key) + 1}-01-01` };
    if (period === 'month') {
        const [y, m] = key.split('-').map(Number);
        const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
        return { period, key, from: `${key}-01`, to: addDays(next, -1), dueDate: next };
    }
    // ISO week: Monday of week 1 is the Monday on or before 4 January.
    const [y, wk] = key.split('-W').map(Number);
    const jan4 = new Date(Date.UTC(y, 0, 4));
    const monday1 = addDays(jan4.toISOString().slice(0, 10), 1 - (jan4.getUTCDay() || 7));
    const from = addDays(monday1, (wk - 1) * 7);
    return { period, key, from, to: addDays(from, 6), dueDate: addDays(from, 7) };
}

export { TIME_ZONE };
