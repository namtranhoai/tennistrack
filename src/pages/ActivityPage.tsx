import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Activity, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useActivityAccess } from '@/hooks/useActivityAccess';
import { getActivity, type ActivityEvent, type ActorType } from '@/services/activityService';

const PAGE_SIZE = 50;

const ACTOR_LABEL: Record<ActorType, string> = {
    guest: 'Guest',
    user: 'User',
    member: 'Member',
    admin: 'Admin',
};
const ACTOR_HINT: Record<ActorType, string> = {
    guest: 'Not signed in',
    user: 'Signed in, not an approved member',
    member: 'Approved team member',
    admin: 'Team admin',
};
const ACTOR_BADGE: Record<ActorType, string> = {
    guest: 'bg-gray-100 text-gray-700',
    user: 'bg-amber-100 text-amber-800',
    member: 'bg-sky-100 text-sky-800',
    admin: 'bg-[#132d24] text-[#a3cf08]',
};

const ENTITY_LABEL: Record<string, string> = {
    matches: 'match',
    players: 'player',
    tournaments: 'tournament',
    tournament_events: 'tournament event',
    tournament_pairs: 'tournament entry',
    match_players: 'match line-up',
    sets: 'set score',
    set_player_tech_stats: 'technical stats',
    set_player_tactical_stats: 'tactical stats',
    set_player_physical_mental_stats: 'physical/mental stats',
    teams: 'team',
    team_members: 'team membership',
    profiles: 'profile',
    team_elo_settings: 'Elo settings',
    rating_history: 'rating history',
    session_series: 'weekly session',
    club_sessions: 'club session',
    fund_entries: 'fund transaction',
    fund_dues: 'fund dues',
    fund_charges: 'amount to pay',
};

const PAGE_LABEL: [RegExp, string][] = [
    [/^\/$/, 'Home'],
    [/^\/login$/, 'Sign in'],
    [/^\/signup$/, 'Sign up'],
    [/^\/choose-team$/, 'Choose team'],
    [/^\/waiting-for-approval$/, 'Waiting for approval'],
    [/^\/t\/:token$/, 'Public tournament page'],
    [/^\/dashboard$/, 'Dashboard'],
    [/^\/dashboard\/rankings$/, 'Rankings'],
    [/^\/dashboard\/matches\/quick$/, 'Enter a result'],
    [/^\/dashboard\/matches\/new$/, 'New match'],
    [/^\/dashboard\/matches\/\d+\/edit$/, 'Edit match'],
    [/^\/dashboard\/matches\/\d+\/compare$/, 'Compare match'],
    [/^\/dashboard\/matches\/\d+$/, 'Match'],
    [/^\/dashboard\/matches$/, 'Matches'],
    [/^\/dashboard\/players\/\d+$/, 'Player'],
    [/^\/dashboard\/players$/, 'Players'],
    [/^\/entry\/:token$/, 'Own tournament entry'],
    [/^\/dashboard\/tournaments\/new$/, 'New tournament'],
    [/^\/dashboard\/tournaments\/new\/quick$/, 'Quick round robin'],
    [/^\/dashboard\/tournaments\/\d+$/, 'Tournament'],
    [/^\/dashboard\/tournaments$/, 'Tournaments'],
    [/^\/dashboard\/live\/\d+$/, 'Live match'],
    [/^\/dashboard\/sessions$/, 'Club sessions'],
    [/^\/dashboard\/fund$/, 'Club fund'],
    [/^\/dashboard\/live$/, 'Live tracking'],
    [/^\/dashboard\/compare$/, 'Compare players'],
    [/^\/dashboard\/team\/admin$/, 'Team admin'],
    [/^\/dashboard\/activity$/, 'Activity'],
];

function pageName(path: string | null): string {
    if (!path) return 'a page';
    const hit = PAGE_LABEL.find(([re]) => re.test(path));
    return hit ? hit[1] : path;
}

function entityLink(e: ActivityEvent): string | null {
    if (!e.entity_id) return null;
    if (e.entity === 'matches') return `/dashboard/matches/${e.entity_id}`;
    if (e.entity === 'players') return `/dashboard/players/${e.entity_id}`;
    if (e.entity === 'tournaments') return `/dashboard/tournaments/${e.entity_id}`;
    return null;
}

function target(e: ActivityEvent, fallback: string): string {
    return e.target_name || e.target_email || fallback;
}

function asSys(e: ActivityEvent): string {
    return e.details?.as_system_admin ? ' (as system admin)' : '';
}

function roleText(e: ActivityEvent): string {
    return typeof e.details?.role === 'string' ? ` as ${e.details.role}` : '';
}

function describe(e: ActivityEvent): string {
    const thing = ENTITY_LABEL[e.entity ?? ''] ?? e.entity ?? 'item';
    const count = e.details?.count ?? 1;
    const many = count > 1 ? ` (${count})` : '';
    // Numeric ids (#12) help; long UUIDs (teams, memberships) only add noise.
    const ref = e.entity_id && count === 1 && /^\d+$/.test(e.entity_id) ? ` #${e.entity_id}` : '';
    switch (e.action) {
        case 'page.view':
            return `Viewed ${pageName(e.path)}${e.entity === 'tournaments' && e.path === '/t/:token' ? ` #${e.entity_id}` : ''}`;
        case 'auth.login':
            return 'Signed in';
        case 'auth.login_failed':
            return 'Failed sign-in (wrong password)';
        case 'auth.logout':
            return 'Signed out';
        case 'auth.signup':
            return 'Created an account';
        case 'auth.login_locked':
            return 'Sign-in refused (account locked)';
        case 'auth.change_password':
            return 'Changed own password';
        case 'auth.password_reset_email':
            return 'Reset own password with an email link';
        case 'team.member_add':
            return `Added ${target(e, 'a member')} (${e.details?.existing_account ? 'existing' : 'new'} account)${roleText(e)}${asSys(e)}`;
        case 'team.member_move':
            return `Moved ${target(e, 'a member')} here from ${e.details?.from_team_name ?? 'another team'}${roleText(e)}${asSys(e)}`;
        case 'team.member_approve':
            return `Approved ${target(e, 'a member')}${roleText(e)}${asSys(e)}`;
        case 'team.member_reject':
            return `Rejected the join request of ${target(e, 'someone')}${asSys(e)}`;
        case 'team.member_role': {
            const r = e.details?.role as { from?: string; to?: string } | undefined;
            return `${r?.to ? `Changed the role of ${target(e, 'a member')}: ${r.from} → ${r.to}` : `Changed ${target(e, 'a member')}`}${asSys(e)}`;
        }
        case 'team.member_activate':
            return `Activated ${target(e, 'a member')}${asSys(e)}`;
        case 'team.member_deactivate':
            return `Deactivated ${target(e, 'a member')}${asSys(e)}`;
        case 'team.member_remove':
            return `Removed ${target(e, 'a member')} from the team${asSys(e)}`;
        case 'team.password_reset':
        case 'system.password_reset':
            return `Reset the password of ${target(e, 'a member')}${asSys(e)}`;
        case 'system.account_lock':
            return `Locked the account of ${target(e, 'someone')}${asSys(e)}${e.details?.reason ? `: ${e.details.reason}` : ''}`;
        case 'system.account_unlock':
            return `Unlocked the account of ${target(e, 'someone')}${asSys(e)}`;
        case 'entry.register':
            return `Registered for tournament${ref}`;
        case 'entry.add':
            return `Added an entry to tournament${ref}`;
        case 'entry.withdraw':
            return `Withdrew an entry from tournament${ref}`;
        case 'draw.save':
            return `Made a draw in tournament #${e.entity_id}`;
        case 'draw.remove':
            return `Removed a draw from tournament${ref}`;
        case 'schedule.save':
            return `Scheduled matches of tournament #${e.entity_id}`;
        case 'match.called':
            return `Called match${ref} to a court`;
        case 'match.uncalled':
            return `Sent match${ref} back to the queue`;
        case 'match.result':
            return `Entered the result of match${ref}`;
        case 'match.confirmed':
            return `Confirmed the result of match${ref}`;
        case 'match.disputed':
            return `Reported a mistake in the result of match${ref}`;
        case 'match.result_removed':
            return `Removed the result of match${ref}`;
        case 'results.publish':
            return `Published the results of tournament${ref}`;
        case 'results.unpublish':
            return `Took back the results of tournament${ref}`;
        case 'session.rsvp':
            return `Answered for club session${ref}`;
        case 'session.cancel':
            return `Cancelled club session${ref}`;
        case 'session.reopen':
            return `Reopened club session${ref}`;
        case 'session.attendance':
            return `Took attendance for club session${ref}`;
        case 'session.pairs':
            return `Made pairs for club session${ref}`;
        case 'session.pairs_delete':
            return `Removed pairs of club session${ref}`;
        case 'session.pairs_swap':
            return `Swapped players in club session${ref}`;
        case 'fund.paid':
            return `Marked payment${ref} as received`;
        case 'fund.unpaid':
            return `Undid payment${ref}`;
        case 'fund.add_people':
            return `Added people to fund dues${ref}`;
        case 'fund.remind':
            return `Sent reminders for fund dues${ref}`;
        case 'rating.recalculate':
            return 'Recalculated ratings';
        case 'create':
            if (e.entity === 'team_members' && e.actor_type === 'user') return 'Asked to join the team';
            return `Created ${thing}${ref}${many}`;
        case 'save':
            return `Saved ${thing}${ref}${many}`;
        case 'update': {
            const cols = e.details?.columns?.length ? `: ${e.details.columns.join(', ')}` : '';
            return `Updated ${thing}${ref}${many}${cols}`;
        }
        case 'restore':
            return `Restored deleted ${thing}${ref}`;
        case 'delete':
            return `Deleted ${thing}${ref}${many}`;
        default:
            return e.action;
    }
}

function device(ua: string | null): string {
    if (!ua) return '';
    const browser = /Edg\//.test(ua) ? 'Edge'
        : /OPR\//.test(ua) ? 'Opera'
        : /Firefox\//.test(ua) ? 'Firefox'
        : /Chrome\//.test(ua) ? 'Chrome'
        : /Safari\//.test(ua) ? 'Safari'
        : '';
    const os = /iPhone|iPad/.test(ua) ? 'iOS'
        : /Android/.test(ua) ? 'Android'
        : /Windows/.test(ua) ? 'Windows'
        : /Mac OS X/.test(ua) ? 'macOS'
        : /Linux/.test(ua) ? 'Linux'
        : '';
    return [browser, os].filter(Boolean).join(' · ');
}

function who(e: ActivityEvent): string {
    if (e.user_name || e.user_email) return e.user_name || e.user_email || '';
    if (e.visitor_id) return `Guest ${e.visitor_id.slice(0, 6)}`;
    return 'Unknown visitor';
}

const fmtTime = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

function ActorBadge({ type }: { type: ActorType }) {
    return (
        <span title={ACTOR_HINT[type]} className={cn('inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold', ACTOR_BADGE[type])}>
            {ACTOR_LABEL[type]}
        </span>
    );
}

function Stat({ label, value, sub }: { label: string; value: number | string; sub?: string }) {
    return (
        <div className="rounded-lg border border-gray-200 bg-white p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</p>
            <p className="mt-1 text-2xl font-bold text-gray-900 tabular-nums">{value}</p>
            {sub && <p className="mt-0.5 text-xs text-gray-500">{sub}</p>}
        </div>
    );
}

const selectClass =
    'rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800 focus:border-[#a3cf08] focus:outline-none focus:ring-2 focus:ring-[#a3cf08]/40';

export default function ActivityPage() {
    const access = useActivityAccess();
    const [days, setDays] = useState(30);
    const [actor, setActor] = useState('');
    const [kind, setKind] = useState('');
    const [team, setTeam] = useState('');
    const [person, setPerson] = useState<{ user?: string; visitor?: string; label: string } | null>(null);
    const [page, setPage] = useState(0);

    const filters = {
        days,
        actor,
        kind,
        team,
        user: person?.user,
        visitor: person?.visitor,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
    };
    const report = useQuery({
        queryKey: ['activity', filters],
        queryFn: () => getActivity(filters),
        enabled: !!access.data?.allowed,
        placeholderData: keepPreviousData,
        refetchInterval: 60_000,
    });

    // One bar per day, including days with no activity.
    const chartData = useMemo(() => {
        const totals = new Map<string, number>();
        for (const r of report.data?.by_day ?? []) totals.set(r.day, (totals.get(r.day) ?? 0) + r.n);
        const out: { day: string; label: string; events: number }[] = [];
        const today = new Date();
        for (let i = days - 1; i >= 0; i--) {
            const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
            const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            out.push({ day: key, label: d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }), events: totals.get(key) ?? 0 });
        }
        return out;
    }, [report.data, days]);

    const setFilter = (fn: () => void) => {
        fn();
        setPage(0);
    };

    if (access.isLoading) {
        return <p className="py-12 text-center text-gray-500">Loading…</p>;
    }
    if (!access.data?.allowed) {
        return (
            <div className="mx-auto max-w-4xl px-4 py-8">
                <div className="rounded-lg border border-yellow-200 bg-yellow-50 px-4 py-3 text-yellow-800">
                    Only team admins can see activity.
                </div>
            </div>
        );
    }

    const data = report.data;
    const s = data?.summary;
    const teams = access.data.teams;
    const showTeamPicker = access.data.system || teams.length > 1;
    const total = s?.total ?? 0;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

    return (
        <div className="mx-auto max-w-6xl space-y-6">
            <div>
                <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900 sm:text-3xl">
                    <Activity className="h-7 w-7 text-[#132d24]" /> Activity
                </h1>
                <p className="mt-1 text-sm text-gray-600">
                    Who signed in, which pages they opened and what they changed: admins, members, users waiting for
                    approval and guests (people who are not signed in, e.g. on a public tournament link).
                </p>
            </div>

            {/* Filters */}
            <div className="flex flex-wrap items-center gap-2">
                <select aria-label="Period" className={selectClass} value={days} onChange={e => setFilter(() => setDays(Number(e.target.value)))}>
                    <option value={1}>Last 24 hours</option>
                    <option value={7}>Last 7 days</option>
                    <option value={30}>Last 30 days</option>
                    <option value={90}>Last 90 days</option>
                    <option value={180}>Last 180 days</option>
                </select>
                <select aria-label="Who" className={selectClass} value={actor} onChange={e => setFilter(() => setActor(e.target.value))}>
                    <option value="">Everyone</option>
                    <option value="guest">Guests</option>
                    <option value="user">Users (not approved)</option>
                    <option value="member,admin">Members and admins</option>
                    <option value="member">Members</option>
                    <option value="admin">Admins</option>
                </select>
                <select aria-label="Activity type" className={selectClass} value={kind} onChange={e => setFilter(() => setKind(e.target.value))}>
                    <option value="">All activity</option>
                    <option value="auth">Sign-ins and sign-outs</option>
                    <option value="auth.login_failed">Failed sign-ins</option>
                    <option value="view">Page views</option>
                    <option value="change">Changes (create, edit, delete)</option>
                    <option value="admin">Member and account admin</option>
                </select>
                {showTeamPicker && (
                    <select aria-label="Team" className={selectClass} value={team} onChange={e => setFilter(() => setTeam(e.target.value))}>
                        <option value="">{access.data.system ? 'All teams' : 'All my teams'}</option>
                        {teams.map(t => (
                            <option key={t.id} value={t.id}>{t.name}</option>
                        ))}
                        {access.data.system && <option value="none">No team</option>}
                    </select>
                )}
                {person && (
                    <button
                        onClick={() => setFilter(() => setPerson(null))}
                        className="inline-flex items-center gap-1 rounded-full bg-[#132d24] px-3 py-1.5 text-sm text-white"
                    >
                        {person.label} <X className="h-4 w-4" aria-label="Clear person filter" />
                    </button>
                )}
            </div>

            {report.error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-red-700">
                    {(report.error as Error).message}
                </div>
            )}

            {/* Headline numbers */}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
                <Stat label="Events" value={s?.total ?? '–'} />
                <Stat label="Signed-in people" value={s?.people ?? '–'} />
                <Stat label="Guests" value={s?.guests ?? '–'} sub="distinct browsers" />
                <Stat label="Page views" value={s?.page_views ?? '–'} />
                <Stat label="Changes" value={s?.changes ?? '–'} />
                <Stat label="Sign-ins" value={s?.logins ?? '–'} sub={s?.failed_logins ? `${s.failed_logins} failed` : undefined} />
            </div>

            {s && (
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-600">
                    {(['admin', 'member', 'user', 'guest'] as ActorType[]).map(t => (
                        <span key={t} className="inline-flex items-center gap-1.5">
                            <ActorBadge type={t} /> <span className="tabular-nums">{s.by_actor[t] ?? 0}</span> events
                        </span>
                    ))}
                </div>
            )}

            {/* Per day */}
            <div className="rounded-lg border border-gray-200 bg-white p-4">
                <h2 className="mb-3 text-sm font-semibold text-gray-900">Events per day</h2>
                <div className="h-48">
                    <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={chartData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                            <CartesianGrid vertical={false} stroke="#eef0f2" />
                            <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#6b7280' }} tickLine={false} axisLine={{ stroke: '#d1d5db' }} interval="preserveStartEnd" minTickGap={16} />
                            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#6b7280' }} tickLine={false} axisLine={false} />
                            <Tooltip cursor={{ fill: '#f3f4f6' }} formatter={(v: number) => [v, 'Events']} />
                            <Bar dataKey="events" fill="#132d24" radius={[4, 4, 0, 0]} maxBarSize={28} />
                        </BarChart>
                    </ResponsiveContainer>
                </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-lg border border-gray-200 bg-white p-4">
                    <h2 className="mb-2 text-sm font-semibold text-gray-900">Most active people</h2>
                    {data?.top_people.length ? (
                        <ul className="divide-y divide-gray-100">
                            {data.top_people.map(p => (
                                <li key={p.user_id} className="flex items-center justify-between gap-2 py-2 text-sm">
                                    <button
                                        className="min-w-0 truncate text-left font-medium text-gray-900 hover:underline"
                                        onClick={() => setFilter(() => setPerson({ user: p.user_id, label: p.user_name || p.user_email || 'User' }))}
                                    >
                                        {p.user_name || p.user_email || 'User'}
                                    </button>
                                    <span className="flex shrink-0 items-center gap-2 text-gray-500">
                                        <ActorBadge type={p.actor_type} />
                                        <span className="tabular-nums">{p.n}</span>
                                    </span>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="text-sm text-gray-500">No signed-in activity in this period.</p>
                    )}
                </div>
                <div className="rounded-lg border border-gray-200 bg-white p-4">
                    <h2 className="mb-2 text-sm font-semibold text-gray-900">Most viewed pages</h2>
                    {data?.top_pages.length ? (
                        <ul className="divide-y divide-gray-100">
                            {data.top_pages.map(p => (
                                <li key={p.path} className="flex items-center justify-between gap-2 py-2 text-sm">
                                    <span className="min-w-0 truncate text-gray-900" title={p.path}>{pageName(p.path)}</span>
                                    <span className="shrink-0 tabular-nums text-gray-500">{p.n}</span>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="text-sm text-gray-500">No page views in this period.</p>
                    )}
                </div>
            </div>

            {/* Event list */}
            <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
                <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
                    <h2 className="text-sm font-semibold text-gray-900">Recent activity</h2>
                    {report.isFetching && <span className="text-xs text-gray-400">Updating…</span>}
                </div>
                {data && data.events.length === 0 && (
                    <p className="px-4 py-8 text-center text-sm text-gray-500">No activity matches these filters.</p>
                )}
                <ul className="divide-y divide-gray-100" data-testid="activity-list">
                    {data?.events.map(e => {
                        const link = entityLink(e);
                        return (
                            <li key={e.id} className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-start sm:gap-4">
                                <time className="w-32 shrink-0 tabular-nums text-gray-500" dateTime={e.occurred_at} title={new Date(e.occurred_at).toLocaleString()}>
                                    {fmtTime(e.occurred_at)}
                                </time>
                                <div className="flex w-48 shrink-0 items-center gap-2 min-w-0">
                                    <ActorBadge type={e.actor_type} />
                                    <button
                                        className="min-w-0 truncate text-left font-medium text-gray-900 hover:underline"
                                        title={e.user_email ?? undefined}
                                        onClick={() =>
                                            setFilter(() =>
                                                setPerson(
                                                    e.user_id
                                                        ? { user: e.user_id, label: who(e) }
                                                        : e.visitor_id
                                                          ? { visitor: e.visitor_id, label: who(e) }
                                                          : null
                                                )
                                            )
                                        }
                                    >
                                        {who(e)}
                                    </button>
                                </div>
                                <div className="min-w-0 flex-1">
                                    <p className="text-gray-800">
                                        {link && e.action !== 'delete' ? (
                                            <Link to={link} className="hover:underline">{describe(e)}</Link>
                                        ) : (
                                            describe(e)
                                        )}
                                    </p>
                                    <p className="text-xs text-gray-500">
                                        {[showTeamPicker ? e.team_name : null, device(e.user_agent), e.ip].filter(Boolean).join(' · ')}
                                    </p>
                                </div>
                            </li>
                        );
                    })}
                </ul>
                {total > PAGE_SIZE && (
                    <div className="flex items-center justify-between border-t border-gray-200 px-4 py-3 text-sm">
                        <button
                            disabled={page === 0}
                            onClick={() => setPage(p => p - 1)}
                            className="rounded-lg border border-gray-300 px-3 py-1.5 disabled:opacity-40"
                        >
                            Newer
                        </button>
                        <span className="text-gray-500">Page {page + 1} of {pages}</span>
                        <button
                            disabled={page + 1 >= pages}
                            onClick={() => setPage(p => p + 1)}
                            className="rounded-lg border border-gray-300 px-3 py-1.5 disabled:opacity-40"
                        >
                            Older
                        </button>
                    </div>
                )}
            </div>
            <p className="text-xs text-gray-500">
                Activity is kept for 180 days (server setting ACTIVITY_RETENTION_DAYS). Passwords and the values typed into forms are never stored; IP addresses are shortened.
            </p>
        </div>
    );
}
