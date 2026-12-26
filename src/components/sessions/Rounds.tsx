import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Shuffle, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useDeleteRound, useMakeRound, useSwapPlayers, type ClubSession, type RoundPerson, type SessionGame, type SessionPerson, type SessionRound } from '@/hooks/useSessions';
import { useTeamRole } from '@/hooks/useTeamRole';
import { cn } from '@/lib/utils';

const nameOf = (p: RoundPerson) => p.name ?? tr('Deleted player');

function resultLink(session: ClubSession, game: SessionGame) {
    const ids = (side: RoundPerson[]) => side.map(p => p.player_id).join(',');
    const query = new URLSearchParams({ a: ids(game.a), b: ids(game.b), date: session.session_date, venue: session.location ?? '' });
    return `/dashboard/matches/quick?${query}`;
}

/** One round: the games by court, and who rests. Admins tap two people to swap them. */
function Round({ session, round, me, canManage, isLast }: { session: ClubSession; round: SessionRound; me: SessionPerson | null; canManage: boolean; isLast: boolean }) {
    const { canEdit } = useTeamRole();
    const swap = useSwapPlayers();
    const remove = useDeleteRound();
    const redo = useMakeRound();
    const [picked, setPicked] = useState<number | null>(null);
    const played = round.games.some(g => g.result);
    const canChange = canManage && !played;
    const busy = swap.isPending || remove.isPending || redo.isPending;
    const error = swap.error ?? remove.error ?? redo.error;

    const inRound = new Set([...round.games.flatMap(g => [...g.a, ...g.b]), ...round.resting].map(p => p.player_id));
    const late = isLast ? [...session.going, ...session.waiting].filter(p => session.present.includes(p.player_id) && !inRound.has(p.player_id)) : [];
    const heading = `round-${session.id}-${round.round_no}`;

    const pick = (id: number) => {
        if (picked === null) setPicked(id);
        else {
            setPicked(null);
            if (picked !== id) swap.mutate({ id: session.id, roundNo: round.round_no, playerIds: [picked, id] });
        }
    };
    const person = (p: RoundPerson) => {
        const look = cn('rounded-md px-1.5 py-0.5 text-left', p.player_id === me?.player_id && 'bg-[#a3cf08]/30 font-semibold');
        if (!canChange || p.name === null) return <span key={p.player_id} className={look}>{nameOf(p)}</span>;
        return (
            <button
                key={p.player_id} type="button" aria-pressed={picked === p.player_id} disabled={busy} onClick={() => pick(p.player_id)}
                className={cn(look, 'min-h-9 hover:bg-gray-100', picked === p.player_id && 'bg-[#132d24] text-white hover:bg-[#132d24]')}
            >
                {nameOf(p)}
            </button>
        );
    };
    const side = (game: SessionGame, which: 'a' | 'b') => (
        <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5 break-words text-sm">
            {game[which].map(person)}
            {game.result?.winner === which && <span className="inline-flex items-center gap-1 px-1.5 text-xs font-medium text-[#4d6304]"><Trophy className="h-3.5 w-3.5" />{tr('Won')}</span>}
        </div>
    );

    return (
        <section aria-labelledby={heading} className="space-y-2">
            <h5 id={heading} className="text-sm font-semibold">{tr('Round {n}', { n: round.round_no })}</h5>
            <ul className="grid gap-2 sm:grid-cols-2">
                {round.games.map(g => (
                    <li key={g.court} className="rounded-lg border p-2.5">
                        <div className="mb-1 flex min-h-8 items-center justify-between gap-2 px-1.5 text-xs text-muted-foreground">
                            <span className="font-medium">{tr('Court {n}', { n: g.court })}{round.format === 'doubles' && g.a.length === 1 && ` · ${tr('singles')}`}</span>
                            {g.result
                                ? <Link to={`/dashboard/matches/${g.result.match_id}`} className="py-1.5 text-sm font-semibold tabular-nums text-[#132d24] underline-offset-4 hover:underline">{g.result.score ?? tr('Result')}</Link>
                                : canEdit && [...g.a, ...g.b].every(p => p.name !== null) && (
                                    <Link to={resultLink(session, g)} className="py-1.5 text-sm font-medium text-[#132d24] underline underline-offset-4">{tr('Enter result')}</Link>
                                )}
                        </div>
                        <div className="flex items-center gap-1">
                            {side(g, 'a')}
                            <span className="shrink-0 text-xs text-muted-foreground">{tr('vs')}</span>
                            {side(g, 'b')}
                        </div>
                    </li>
                ))}
            </ul>
            {round.resting.length > 0 && <div className="flex flex-wrap items-center gap-1 text-sm"><span className="text-muted-foreground">{tr('Resting:')}</span>{round.resting.map(person)}</div>}
            {late.length > 0 && <div className="flex flex-wrap items-center gap-1 text-sm"><span className="text-muted-foreground">{tr('Not in this round:')}</span>{late.map(person)}</div>}
            {canChange && (
                <div className="flex flex-wrap items-center gap-2">
                    {isLast && (
                        <>
                            <Button
                                type="button" size="sm" variant="outline" disabled={busy}
                                onClick={() => redo.mutate({ id: session.id, round_no: round.round_no, replace: true, courts: round.courts, format: round.format, mode: round.mode })}
                            >
                                {tr('Other pairs')}
                            </Button>
                            <Button type="button" size="sm" variant="ghost" className="text-red-700" disabled={busy} onClick={() => remove.mutate({ id: session.id, roundNo: round.round_no })}>
                                {tr('Remove round {n}', { n: round.round_no })}
                            </Button>
                        </>
                    )}
                    <p role="status" className="text-xs text-muted-foreground">{picked === null ? tr('Tap two names to swap them.') : tr('Now tap who to swap with.')}</p>
                </div>
            )}
            {error && <p role="alert" className="text-sm text-red-600">{error.message}</p>}
        </section>
    );
}

/** Makes the next round. Starts with the choices of the round before. */
function NextRound({ session: s }: { session: ClubSession }) {
    const make = useMakeRound();
    const last: SessionRound | undefined = s.rounds[s.rounds.length - 1];
    const people = s.present.length || s.going.length;
    const [chosen, setChosen] = useState<{ courts?: string; format?: SessionRound['format']; mode?: SessionRound['mode'] }>({});
    const format = chosen.format ?? last?.format ?? 'doubles';
    const mode = chosen.mode ?? last?.mode ?? 'balanced';
    const courts = chosen.courts ?? String(last?.courts ?? Math.min(20, Math.max(1, Math.floor(people / (format === 'doubles' ? 4 : 2)))));
    const select = 'h-10 w-full rounded-md border border-input bg-background px-2 text-sm';
    const roundNo = (last?.round_no ?? 0) + 1;

    return (
        <form
            className="space-y-2 rounded-lg bg-gray-50 p-3"
            onSubmit={e => {
                e.preventDefault();
                make.mutate({ id: s.id, round_no: roundNo, replace: false, courts: Number(courts), format, mode });
            }}
        >
            <div className="grid grid-cols-[4.5rem_1fr_1fr] gap-2">
                <label className="space-y-1 text-xs font-medium">{tr('Courts')}
                    <input type="number" inputMode="numeric" min={1} max={20} required value={courts} onChange={e => setChosen({ ...chosen, courts: e.target.value })} className={select} />
                </label>
                <label className="space-y-1 text-xs font-medium">{tr('Format')}
                    <select value={format} onChange={e => setChosen({ ...chosen, format: e.target.value as SessionRound['format'] })} className={select}>
                        <option value="doubles">{tr('Doubles')}</option>
                        <option value="singles">{tr('Singles')}</option>
                    </select>
                </label>
                <label className="space-y-1 text-xs font-medium">{tr('Pair by')}
                    <select value={mode} onChange={e => setChosen({ ...chosen, mode: e.target.value as SessionRound['mode'] })} className={select}>
                        <option value="balanced">{tr('Balanced (Elo)')}</option>
                        <option value="random">{tr('Random')}</option>
                    </select>
                </label>
            </div>
            <p className="text-xs text-muted-foreground">
                {s.present.length > 0 ? tr('From the {n} people who are present.', { n: people }) : tr('Nobody is marked present yet, so from the {n} people with a spot.', { n: people })}
            </p>
            <Button type="submit" className="h-11 w-full gap-2 sm:w-auto" disabled={make.isPending || people < 2}>
                <Shuffle className="h-4 w-4" /> {tr('Make round {n}', { n: roundNo })}
            </Button>
            {make.isError && <p role="alert" className="text-sm text-red-600">{make.error.message}</p>}
        </form>
    );
}

/** Who plays whom, for everyone to see. The newest round is on top. */
export function Rounds({ session, me, canManage }: { session: ClubSession; me: SessionPerson | null; canManage: boolean }) {
    if (!canManage && !session.rounds.length) return null;
    const heading = `pairs-${session.id}`;
    const newest = session.rounds[session.rounds.length - 1];
    return (
        <section aria-labelledby={heading} className="space-y-3 border-t pt-3">
            <h4 id={heading} className="font-semibold">{tr('Pairs')}</h4>
            {canManage && <NextRound session={session} />}
            {[...session.rounds].reverse().map(r => <Round key={r.round_no} session={session} round={r} me={me} canManage={canManage} isLast={r === newest} />)}
        </section>
    );
}
