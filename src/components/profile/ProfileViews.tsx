/**
 * Building blocks of the player profile, shared by the team page
 * (/dashboard/players/:id) and the public page (/p/:token).
 * With `linked` off (public page) nothing links into the dashboard.
 */
import { dateLocale, tr } from '@/lib/i18n';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChevronDown, ChevronRight, Flame, Medal, Swords, TrendingDown, TrendingUp, Trophy, Users } from 'lucide-react';
import { cn, parseLocalDate } from '@/lib/utils';
import { PlayerAvatar } from '@/components/players/PlayerAvatar';
import type {
    MatchPerson, PersonRecord, PlayerMatch, PlayerRating, PlayerSummary, PlayerTournament, PublicPlayerProfile,
} from '@/services/playerProfileService';

const LIME = '#a3cf08';
const GREEN = '#132d24';

function formatDay(date: string, withYear = true): string {
    return parseLocalDate(date).toLocaleDateString(dateLocale ?? 'en-GB', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) });
}

function Section({ title, icon, children, className, aside }: { title: string; icon?: ReactNode; children: ReactNode; className?: string; aside?: ReactNode }) {
    return (
        <section className={cn('rounded-xl border bg-white shadow-sm', className)}>
            <div className="flex items-center justify-between gap-2 px-4 sm:px-5 pt-4 pb-2">
                <h3 className="font-semibold text-base flex items-center gap-2">{icon}{title}</h3>
                {aside}
            </div>
            <div className="px-4 sm:px-5 pb-4">{children}</div>
        </section>
    );
}

/** W / L squares, newest first. Letters as well as colour. */
export function FormPills({ form, size = 'md', dark = false }: { form: ('W' | 'L')[]; size?: 'sm' | 'md'; dark?: boolean }) {
    if (!form.length) return <span className={cn('text-sm', dark ? 'text-white/60' : 'text-muted-foreground')}>{tr('No matches yet')}</span>;
    return (
        <span className="inline-flex gap-1.5" aria-label={tr('Recent form, newest first: {form}', { form: form.map(r => tr(r)).join(' ') })}>
            {form.map((r, i) => (
                <span
                    key={i}
                    className={cn(
                        'inline-flex items-center justify-center rounded-md font-bold',
                        size === 'sm' ? 'h-6 w-6 text-xs' : 'h-8 w-8 text-sm',
                        r === 'W' ? 'bg-[#a3cf08] text-[#132d24]' : dark ? 'bg-white/15 text-white' : 'bg-gray-200 text-gray-700'
                    )}
                >
                    {tr(r)}
                </span>
            ))}
        </span>
    );
}

export function ProfileHero({ profile, badge, actions }: { profile: PublicPlayerProfile; badge?: ReactNode; actions?: ReactNode }) {
    const { player, summary, rating } = profile;
    const facts = [player.level && tr('Level {level}', { level: player.level }), player.dominant_hand && tr(`${player.dominant_hand}-handed`),
        player.backhand_type && tr('{backhand_type} backhand', { backhand_type: tr(player.backhand_type) })].filter(Boolean) as string[];
    return (
        <div className="relative overflow-hidden rounded-2xl text-white shadow-sm" style={{ backgroundColor: GREEN }}>
            <div aria-hidden className="absolute -top-24 -right-20 h-72 w-72 rounded-full" style={{ background: `radial-gradient(circle, ${LIME}55, transparent 70%)` }} />
            <div className="relative p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center gap-5">
                <PlayerAvatar url={player.avatar_url} alt={player.full_name} size="lg" className="ring-4 ring-[#a3cf08] shrink-0" />
                <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-2xl sm:text-3xl font-bold tracking-tight break-words">{player.full_name}</h2>
                        {badge}
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-white/75 capitalize">
                        {player.team_name && <span className="normal-case">{player.team_name}</span>}
                        {facts.map(f => <span key={f}>· {f}</span>)}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                        <span className="text-xs uppercase tracking-wider text-white/60">{tr('Last 5')}</span>
                        <FormPills form={summary.form} dark />
                    </div>
                </div>
                <div className="flex sm:flex-col gap-4 sm:gap-1 sm:text-right">
                    {rating ? (
                        <>
                            <div>
                                <div className="text-xs uppercase tracking-wider text-white/60">{tr('Elo')}</div>
                                <div className="text-3xl font-extrabold tabular-nums" style={{ color: LIME }}>{Math.round(rating.current)}</div>
                            </div>
                            <div className="text-sm text-white/80">{tr('#{rank} of {rankedPlayers}', { rank: rating.rank, rankedPlayers: rating.rankedPlayers })}</div>
                        </>
                    ) : (
                        <div className="text-sm text-white/60">{tr('Not rated yet')}</div>
                    )}
                </div>
            </div>
            {actions && <div className="relative border-t border-white/10 px-5 sm:px-6 py-3 flex flex-wrap gap-2">{actions}</div>}
        </div>
    );
}

function Tile({ label, value, sub, icon }: { label: string; value: ReactNode; sub?: ReactNode; icon?: ReactNode }) {
    return (
        <div className="rounded-xl border bg-white p-4 shadow-sm">
            <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">{icon}{label}</div>
            <div className="mt-1 text-2xl font-bold tabular-nums">{value}</div>
            {sub && <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>}
        </div>
    );
}

export function StatTiles({ summary, rating }: { summary: PlayerSummary; rating: PlayerRating | null }) {
    const streak = summary.currentStreak;
    const change = rating?.change30d ?? 0;
    return (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Tile
                label={tr('Record')} icon={<Trophy className="h-3.5 w-3.5" />}
                value={<>{summary.wins}<span className="text-muted-foreground font-medium">–</span>{summary.losses}</>}
                sub={tr('{played} matches · {winRate}% won', { played: summary.played, winRate: summary.winRate })}
            />
            <Tile
                label={tr('Singles / Doubles')} icon={<Users className="h-3.5 w-3.5" />}
                value={<span className="text-xl">{summary.singles.wins}–{summary.singles.losses} <span className="text-muted-foreground">/</span> {summary.doubles.wins}–{summary.doubles.losses}</span>}
                sub={tr('{x} · {x2} won', { x: summary.singles.played ? summary.singles.winRate + '%' : '–', x2: summary.doubles.played ? summary.doubles.winRate + '%' : '–' })}
            />
            <Tile
                label={tr('Streak')} icon={<Flame className="h-3.5 w-3.5" />}
                value={streak ? `${streak.count} ${tr(streak.result === 'win' ? (streak.count > 1 ? 'wins' : 'win') : (streak.count > 1 ? 'losses' : 'loss'))}` : '–'}
                sub={tr('Best win streak: {longestWinStreak}', { longestWinStreak: summary.longestWinStreak })}
            />
            <Tile
                label={tr('Rating')} icon={<Medal className="h-3.5 w-3.5" />}
                value={rating ? Math.round(rating.current) : '–'}
                sub={rating ? (
                    <span className="inline-flex items-center gap-1">
                        {change > 0 ? <TrendingUp className="h-3 w-3 text-green-600" /> : change < 0 ? <TrendingDown className="h-3 w-3 text-red-600" /> : null}
                        {tr('{x}{change} in 30 days · peak {round}', { x: change > 0 ? '+' : '', change, round: Math.round(rating.peak) })}
                    </span>
                ) : tr('After the first rated match')}
            />
        </div>
    );
}

export function RatingChart({ rating }: { rating: PlayerRating | null }) {
    const data = useMemo(() => (rating?.history ?? []).map((h, i) => ({ i, date: h.date, rating: Math.round(h.rating) })), [rating]);
    // Round axis ends to a tidy step so the ticks read 1000, 1050, 1100...
    const ticks = useMemo(() => {
        if (data.length < 2) return [];
        const lo = Math.min(...data.map(d => d.rating)), hi = Math.max(...data.map(d => d.rating));
        const step = hi - lo > 300 ? 100 : hi - lo > 120 ? 50 : 25;
        const out: number[] = [];
        for (let v = Math.floor(lo / step) * step; v <= Math.ceil(hi / step) * step; v += step) out.push(v);
        return out;
    }, [data]);
    return (
        <Section title={tr('Rating history')} icon={<TrendingUp className="h-4 w-4 text-emerald-600" />}>
            {data.length < 2 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">{tr('The chart appears after a few rated matches.')}</p>
            ) : (
                <div className="h-56" role="img" aria-label={tr('Elo rating over time, now {rating}', { rating: data[data.length - 1].rating })}>
                    <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
                            <CartesianGrid vertical={false} stroke="#eef0f2" />
                            <XAxis
                                dataKey="i" type="number" domain={['dataMin', 'dataMax']} tickLine={false} axisLine={false}
                                tick={{ fontSize: 11, fill: '#6b7280' }} minTickGap={40}
                                tickFormatter={(i: number) => (data[i] ? formatDay(data[i].date, false) : '')}
                            />
                            <YAxis domain={[ticks[0], ticks[ticks.length - 1]]} ticks={ticks} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: '#6b7280' }} allowDecimals={false} width={48} />
                            <Tooltip
                                cursor={{ stroke: '#9ca3af', strokeDasharray: '3 3' }}
                                labelFormatter={(i: number) => (data[i] ? formatDay(data[i].date) : '')}
                                formatter={(v: number) => [v, 'Elo']}
                                contentStyle={{ borderRadius: 8, border: '1px solid #e5e7eb', fontSize: 12 }}
                            />
                            <Line type="monotone" dataKey="rating" stroke="#15803d" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                        </LineChart>
                    </ResponsiveContainer>
                </div>
            )}
        </Section>
    );
}

function PersonName({ p, linked }: { p: { player_id: number | null; name: string }; linked: boolean }) {
    if (linked && p.player_id) {
        return <Link to={`/dashboard/players/${p.player_id}`} className="hover:underline">{p.name}</Link>;
    }
    return <>{p.name}</>;
}

const names = (people: MatchPerson[], linked: boolean) =>
    people.length === 0 ? <span className="text-muted-foreground">{tr('Unknown')}</span> : people.map((p, i) => (
        <span key={i}>{i > 0 && ' & '}<PersonName p={p} linked={linked} /></span>
    ));

export function MatchRow({ m, linked }: { m: PlayerMatch; linked: boolean }) {
    const body = (
        <div className="flex items-center gap-3 py-2.5">
            <span className={cn('inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-xs font-bold',
                m.result === 'win' ? 'bg-[#a3cf08] text-[#132d24]' : 'bg-gray-200 text-gray-700')}>
                {m.result === 'win' ? tr('W') : tr('L')}
            </span>
            <div className="min-w-0 flex-1">
                <div className="text-sm font-medium truncate">{tr('vs')} {names(m.opponents, false)}</div>
                <div className="text-xs text-muted-foreground truncate">
                    {formatDay(m.date)}
                    {m.partners.length > 0 && <> {tr('· with {map}', { map: m.partners.map(p => p.name).join(' & ') })}</>}
                    {m.tournament && <> · {m.tournament.name}</>}
                </div>
            </div>
            <div className="text-sm font-semibold tabular-nums text-right shrink-0">{m.score || '–'}</div>
        </div>
    );
    return linked
        ? <Link to={`/dashboard/matches/${m.match_id}`} className="block rounded-md px-1 -mx-1 hover:bg-gray-50">{body}</Link>
        : <div className="px-1 -mx-1">{body}</div>;
}

export function MatchHistory({ matches, linked, total, initial = 10 }: { matches: PlayerMatch[]; linked: boolean; total: number; initial?: number }) {
    const [showAll, setShowAll] = useState(false);
    const list = showAll ? matches : matches.slice(0, initial);
    return (
        <Section title={tr('Match history')} icon={<Swords className="h-4 w-4 text-sky-600" />} aside={<span className="text-xs text-muted-foreground">{total > matches.length ? tr('Latest {n} of {total}', { n: matches.length, total }) : tr('{total} matches', { total })}</span>}>
            {matches.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">{tr('No completed matches yet.')}</p>
            ) : (
                <>
                    <div className="divide-y">{list.map(m => <MatchRow key={m.match_id} m={m} linked={linked} />)}</div>
                    {matches.length > initial && (
                        <button type="button" onClick={() => setShowAll(s => !s)} className="mt-2 text-sm font-medium text-emerald-700 hover:underline">
                            {showAll ? tr('Show fewer') : tr('Show all {n}', { n: matches.length })}
                        </button>
                    )}
                </>
            )}
        </Section>
    );
}

function RecordBar({ r }: { r: { wins: number; losses: number; played: number } }) {
    const pct = r.played ? (r.wins / r.played) * 100 : 0;
    return (
        <div className="h-1.5 w-full rounded-full bg-gray-200 overflow-hidden" aria-hidden>
            <div className="h-full rounded-full bg-[#15803d]" style={{ width: `${pct}%` }} />
        </div>
    );
}

/** Opponents, most played first. Tap one for the head-to-head list. */
export function HeadToHead({ opponents, matches, linked, limit = 8 }: { opponents: PersonRecord[]; matches: PlayerMatch[]; linked: boolean; limit?: number }) {
    const [open, setOpen] = useState<string | null>(null);
    const [showAll, setShowAll] = useState(false);
    const list = showAll ? opponents : opponents.slice(0, limit);
    const keyOf = (p: MatchPerson) => (p.player_id != null ? String(p.player_id) : `name:${p.name.trim().toLowerCase()}`);
    return (
        <Section title={tr('Head-to-head')} icon={<Users className="h-4 w-4 text-amber-600" />} aside={<span className="text-xs text-muted-foreground">{tr('Most played')}</span>}>
            {opponents.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">{tr('No opponents yet.')}</p>
            ) : (
                <div className="divide-y">
                    {list.map(o => {
                        const isOpen = open === o.key;
                        const games = isOpen ? matches.filter(m => m.opponents.some(p => keyOf(p) === o.key)) : [];
                        return (
                            <div key={o.key}>
                                <button
                                    type="button"
                                    onClick={() => setOpen(isOpen ? null : o.key)}
                                    aria-expanded={isOpen}
                                    className="w-full flex items-center gap-3 py-2.5 text-left hover:bg-gray-50 rounded-md px-1 -mx-1"
                                >
                                    {isOpen ? <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" /> : <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />}
                                    <PlayerAvatar url={o.avatar_url} alt={o.name} size="sm" className="!w-8 !h-8 !text-sm shrink-0" />
                                    <div className="min-w-0 flex-1 space-y-1">
                                        <div className="text-sm font-medium truncate">{o.name}</div>
                                        <RecordBar r={o} />
                                    </div>
                                    <div className="text-right shrink-0">
                                        <div className="text-sm font-semibold tabular-nums">{o.wins}–{o.losses}</div>
                                        <div className="text-xs text-muted-foreground">{tr('{played} played', { played: o.played })}</div>
                                    </div>
                                </button>
                                {isOpen && (
                                    <div className="ml-6 mb-2 rounded-lg bg-gray-50 px-3">
                                        {linked && o.player_id && (
                                            <div className="pt-2 text-xs"><PersonName p={o} linked /> · <span className="text-muted-foreground">{tr('last played {formatDay}', { formatDay: formatDay(o.lastPlayed) })}</span></div>
                                        )}
                                        <div className="divide-y">{games.map(m => <MatchRow key={m.match_id} m={m} linked={linked} />)}</div>
                                    </div>
                                )}
                            </div>
                        );
                    })}
                    {opponents.length > limit && (
                        <button type="button" onClick={() => setShowAll(s => !s)} className="pt-2 text-sm font-medium text-emerald-700 hover:underline">
                            {showAll ? tr('Show fewer') : tr('Show all {n}', { n: opponents.length })}
                        </button>
                    )}
                </div>
            )}
        </Section>
    );
}

export function Partners({ partners, linked }: { partners: PersonRecord[]; linked: boolean }) {
    if (partners.length === 0) return null;
    return (
        <Section title={tr('Doubles partners')} icon={<Users className="h-4 w-4 text-violet-600" />}>
            <div className="divide-y">
                {partners.slice(0, 6).map(p => (
                    <div key={p.key} className="flex items-center gap-3 py-2">
                        <PlayerAvatar url={p.avatar_url} alt={p.name} size="sm" className="!w-8 !h-8 !text-sm shrink-0" />
                        <div className="min-w-0 flex-1 text-sm font-medium truncate"><PersonName p={p} linked={linked} /></div>
                        <div className="text-sm tabular-nums">{p.wins}–{p.losses}</div>
                        <div className="w-12 text-right text-xs text-muted-foreground">{p.winRate}%</div>
                    </div>
                ))}
            </div>
        </Section>
    );
}

export function TournamentsPlayed({ tournaments, linked }: { tournaments: PlayerTournament[]; linked: boolean }) {
    if (tournaments.length === 0) return null;
    return (
        <Section title={tr('Tournaments')} icon={<Trophy className="h-4 w-4 text-amber-500" />} aside={<span className="text-xs text-muted-foreground">{tr('{n} played', { n: tournaments.length })}</span>}>
            <div className="divide-y">
                {tournaments.map(t => (
                    <div key={t.id} className="flex items-center gap-3 py-2">
                        <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium truncate">
                                {linked ? <Link to={`/dashboard/tournaments/${t.id}`} className="hover:underline">{t.name}</Link> : t.name}
                            </div>
                            <div className="text-xs text-muted-foreground">{formatDay(t.date)}</div>
                        </div>
                        <div className="text-sm tabular-nums">{t.wins}–{t.losses}</div>
                    </div>
                ))}
            </div>
        </Section>
    );
}

/** Everything below the header, same on the team and public pages. */
export function ProfileBody({ profile, linked }: { profile: PublicPlayerProfile; linked: boolean }) {
    return (
        <div className="space-y-4">
            <StatTiles summary={profile.summary} rating={profile.rating} />
            <div className="grid gap-4 lg:grid-cols-2">
                <RatingChart rating={profile.rating} />
                <HeadToHead opponents={profile.summary.opponents} matches={profile.matches} linked={linked} />
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
                <MatchHistory matches={profile.matches} linked={linked} total={profile.summary.played} />
                <div className="space-y-4">
                    <Partners partners={profile.summary.partners} linked={linked} />
                    <TournamentsPlayed tournaments={profile.tournaments} linked={linked} />
                </div>
            </div>
        </div>
    );
}
