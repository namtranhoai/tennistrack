import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowLeft, ArrowUp, ClipboardPaste, Plus, Shuffle, Trash2, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { usePlayers } from '@/hooks/usePlayers';
import { useCreateTournament } from '@/hooks/useTournaments';
import {
    addMinutes,
    assignSlots,
    checkSchedule,
    DEFAULT_SCORING,
    describeScoring,
    generateSchedule,
    parseScheduleText,
    ScheduledGame,
    TournamentScoring,
} from '@/lib/tournament';
import { toISODate } from '@/lib/elo';
import { emptySlot, PlayerSlot, Slot, slotFilled, slotFromName, slotToPlayer } from '@/components/tournaments/PlayerSlot';
import { cn } from '@/lib/utils';

type Format = 'singles' | 'doubles';

interface PairDraft {
    p1: Slot;
    p2: Slot;
}

const emptyPair = (): PairDraft => ({ p1: emptySlot(), p2: emptySlot() });
const selectClass = 'flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm';

export default function TournamentNewPage() {
    const navigate = useNavigate();
    const { data: players = [] } = usePlayers();
    const createTournament = useCreateTournament();

    const [name, setName] = useState('');
    const [date, setDate] = useState(toISODate(new Date()));
    const [location, setLocation] = useState('');
    const [surface, setSurface] = useState('hard');
    const [format, setFormat] = useState<Format>('doubles');
    const [courts, setCourts] = useState(1);
    const [startTime, setStartTime] = useState('07:00');
    const [slotMinutes, setSlotMinutes] = useState(30);
    const [scoring, setScoring] = useState<TournamentScoring>(DEFAULT_SCORING);
    const [pointsForWin, setPointsForWin] = useState(1);
    const [notes, setNotes] = useState('');

    const [pairs, setPairs] = useState<PairDraft[]>([emptyPair(), emptyPair(), emptyPair(), emptyPair()]);
    const [games, setGames] = useState<ScheduledGame[]>([]);

    const [showImport, setShowImport] = useState(false);
    const [importText, setImportText] = useState('');
    const [importNote, setImportNote] = useState<string[]>([]);
    const [submitError, setSubmitError] = useState<string | null>(null);

    const seeds = pairs.map((_, i) => i + 1);
    const takenIds = useMemo(
        () => new Set(pairs.flatMap(p => [p.p1.playerId, p.p2.playerId]).filter(Boolean)),
        [pairs]
    );
    const isDoubles = format === 'doubles';

    const pairName = (seed: number) => {
        const p = pairs[seed - 1];
        if (!p) return `Pair ${seed}`;
        const a = slotFilled(p.p1) ? slotToPlayer(p.p1, players).name : '?';
        if (!isDoubles) return a;
        const b = slotFilled(p.p2) ? slotToPlayer(p.p2, players).name : '?';
        return `${a} & ${b}`;
    };

    const issues = useMemo(() => checkSchedule(games, seeds, courts), [games, seeds.length, courts]); // eslint-disable-line react-hooks/exhaustive-deps

    const validation = useMemo(() => {
        const errors: string[] = [];
        if (!name.trim()) errors.push('Give the tournament a name.');
        if (!date) errors.push('Choose a date.');
        if (pairs.length < 2) errors.push('Add at least 2 pairs.');
        const slots = pairs.flatMap(p => (isDoubles ? [p.p1, p.p2] : [p.p1]));
        if (!slots.every(slotFilled)) errors.push(`Fill in every ${isDoubles ? 'pair' : 'player'}.`);
        const ids = slots.filter(s => s.playerId).map(s => s.playerId);
        if (new Set(ids).size !== ids.length) errors.push('A player is in two pairs.');
        if (games.length === 0) errors.push('Create the schedule (Generate, or paste your own).');
        if (games.some(g => g.seedA > pairs.length || g.seedB > pairs.length)) errors.push('The schedule uses a pair that no longer exists.');
        issues.filter(i => i.level === 'error').forEach(i => errors.push(i.message));
        return errors;
    }, [name, date, pairs, isDoubles, games, issues]);

    // ----- pairs -----
    const updatePair = (index: number, which: 'p1' | 'p2', patch: Partial<Slot>) =>
        setPairs(prev => prev.map((p, i) => (i === index ? { ...p, [which]: { ...p[which], ...patch } } : p)));

    const removePair = (index: number) => {
        const seed = index + 1;
        setPairs(prev => prev.filter((_, i) => i !== index));
        setGames(prev =>
            prev
                .filter(g => g.seedA !== seed && g.seedB !== seed)
                .map((g, i) => ({
                    ...g,
                    matchNo: i + 1,
                    seedA: g.seedA > seed ? g.seedA - 1 : g.seedA,
                    seedB: g.seedB > seed ? g.seedB - 1 : g.seedB,
                }))
        );
    };

    // ----- schedule -----
    const handleGenerate = () => {
        if (games.length > 0 && !window.confirm('Replace the current schedule with a new round robin?')) return;
        setGames(generateSchedule(pairs.length, { courts, startTime, slotMinutes }));
    };

    const updateGame = (index: number, patch: Partial<ScheduledGame>) =>
        setGames(prev => prev.map((g, i) => (i === index ? { ...g, ...patch } : g)));

    const moveGame = (index: number, dir: -1 | 1) =>
        setGames(prev => {
            const j = index + dir;
            if (j < 0 || j >= prev.length) return prev;
            const next = prev.slice();
            [next[index], next[j]] = [next[j], next[index]];
            return next.map((g, i) => ({ ...g, matchNo: i + 1 }));
        });

    const removeGame = (index: number) =>
        setGames(prev => prev.filter((_, i) => i !== index).map((g, i) => ({ ...g, matchNo: i + 1 })));

    const addGame = () =>
        setGames(prev => {
            const last = prev[prev.length - 1];
            return [
                ...prev,
                {
                    round: last?.round ?? 1,
                    matchNo: prev.length + 1,
                    seedA: 0,
                    seedB: 0,
                    time: last?.time ? addMinutes(last.time, slotMinutes) : startTime,
                    court: last?.court ?? '',
                },
            ];
        });

    const fillTimes = () =>
        setGames(prev => {
            const slots = assignSlots(prev, courts);
            return prev.map((g, i) => ({
                ...g,
                time: startTime ? addMinutes(startTime, slots[i] * slotMinutes) : g.time,
                court: courts > 1 ? String(slots.slice(0, i).filter(s => s === slots[i]).length + 1) : g.court,
            }));
        });

    const handleImport = () => {
        const result = parseScheduleText(importText);
        if (result.games.length === 0) {
            setImportNote(result.warnings);
            return;
        }
        const doubles = result.pairs.some(p => p.length > 1);
        setFormat(doubles ? 'doubles' : 'singles');
        setPairs(result.pairs.map(names => ({
            p1: slotFromName(names[0] || '', players),
            p2: names[1] ? slotFromName(names[1], players) : emptySlot(),
        })));
        setGames(result.games);
        const firstTime = result.games.find(g => g.time)?.time;
        if (firstTime) setStartTime(firstTime);
        const linked = result.pairs.flat().filter(n => slotFromName(n, players).playerId).length;
        setImportNote([
            `Read ${result.pairs.length} ${doubles ? 'pairs' : 'players'} and ${result.games.length} matches. ${linked} of ${result.pairs.flat().length} names matched team players; the rest are guests (check below).`,
            ...result.warnings,
        ]);
        setShowImport(false);
    };

    // ----- save -----
    const handleSave = () => {
        setSubmitError(null);
        if (validation.length > 0) return;
        const pairRows = pairs.map((p, i) => {
            const a = slotToPlayer(p.p1, players);
            const b = isDoubles ? slotToPlayer(p.p2, players) : null;
            return {
                seed: i + 1,
                player1_id: a.id,
                player1_name: a.name,
                player2_id: b?.id ?? null,
                player2_name: b?.name ?? null,
            };
        });
        createTournament.mutate(
            {
                input: {
                    name: name.trim(),
                    event_date: date,
                    location: location.trim() || null,
                    surface,
                    format,
                    courts,
                    start_time: startTime || null,
                    slot_minutes: slotMinutes,
                    scoring,
                    points_for_win: pointsForWin,
                    notes: notes.trim() || null,
                },
                pairs: pairRows,
                games: games.map((g, i) => ({ ...g, matchNo: i + 1 })),
            },
            {
                onSuccess: id => navigate(`/dashboard/tournaments/${id}`),
                onError: (err: any) => setSubmitError(err?.message || 'Failed to create the tournament'),
            }
        );
    };

    return (
        <div className="max-w-4xl mx-auto space-y-6 pb-32 lg:pb-12">
            <div className="flex items-center space-x-4">
                <Button variant="ghost" size="icon" onClick={() => navigate(-1)}>
                    <ArrowLeft className="h-4 w-4" />
                </Button>
                <div>
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2">
                        <Trophy className="h-7 w-7 text-[#a3cf08]" /> New tournament
                    </h2>
                    <p className="text-sm text-muted-foreground">Round robin: every pair plays every other pair once.</p>
                </div>
            </div>

            {/* Import */}
            <Card>
                <CardContent className="pt-6 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <p className="font-medium">Already have a schedule?</p>
                            <p className="text-sm text-muted-foreground">Paste it as text: pairs, rounds, match times are read automatically.</p>
                        </div>
                        <Button variant="outline" onClick={() => setShowImport(v => !v)}>
                            <ClipboardPaste className="h-4 w-4 mr-2" /> Paste schedule
                        </Button>
                    </div>
                    {showImport && (
                        <div className="space-y-2">
                            <textarea
                                className="w-full min-h-[200px] rounded-md border border-input bg-background p-3 font-mono text-xs"
                                placeholder={'ROUND 1 — Pair 5 rests\n- Match 1 | 7:05\n  Player A & Player B — Player C & Player D\n- Match 2 | 7:30\n  ...'}
                                value={importText}
                                onChange={e => setImportText(e.target.value)}
                            />
                            <Button onClick={handleImport} disabled={!importText.trim()}>Read schedule</Button>
                        </div>
                    )}
                    {importNote.length > 0 && (
                        <div className="rounded-md border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900 space-y-1">
                            {importNote.map(n => <p key={n}>{n}</p>)}
                        </div>
                    )}
                </CardContent>
            </Card>

            {/* Details */}
            <Card>
                <CardHeader><CardTitle className="text-lg">Details</CardTitle></CardHeader>
                <CardContent className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-1 md:col-span-2">
                        <label className="text-sm font-medium">Name</label>
                        <Input placeholder="Club doubles round robin" value={name} onChange={e => setName(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                        <label className="text-sm font-medium">Date</label>
                        <Input type="date" value={date} onChange={e => setDate(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                        <label className="text-sm font-medium">Venue</label>
                        <Input placeholder="Club / courts" value={location} onChange={e => setLocation(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                        <label className="text-sm font-medium">Format</label>
                        <div className="grid grid-cols-2 gap-2">
                            {(['doubles', 'singles'] as Format[]).map(f => (
                                <button
                                    key={f}
                                    type="button"
                                    onClick={() => setFormat(f)}
                                    className={cn(
                                        'h-9 rounded-md border text-sm font-medium capitalize',
                                        format === f ? 'bg-[#132d24] text-white border-[#132d24]' : 'bg-white hover:bg-gray-50'
                                    )}
                                >
                                    {f}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="space-y-1">
                        <label className="text-sm font-medium">Surface</label>
                        <select value={surface} onChange={e => setSurface(e.target.value)} className={selectClass}>
                            <option value="hard">Hard</option>
                            <option value="clay">Clay</option>
                            <option value="grass">Grass</option>
                            <option value="carpet">Carpet</option>
                        </select>
                    </div>
                    <div className="space-y-1">
                        <label className="text-sm font-medium">Courts</label>
                        <Input type="number" min={1} max={20} value={courts} onChange={e => setCourts(Math.max(1, parseInt(e.target.value, 10) || 1))} />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                            <label className="text-sm font-medium">First match</label>
                            <Input type="time" value={startTime} onChange={e => setStartTime(e.target.value)} />
                        </div>
                        <div className="space-y-1">
                            <label className="text-sm font-medium">Minutes / match</label>
                            <Input type="number" min={5} max={240} value={slotMinutes} onChange={e => setSlotMinutes(Math.max(5, parseInt(e.target.value, 10) || 30))} />
                        </div>
                    </div>
                    <div className="space-y-1">
                        <label className="text-sm font-medium">Match length</label>
                        <select
                            value={scoring.setsToWin}
                            onChange={e => setScoring(s => ({ ...s, setsToWin: parseInt(e.target.value, 10) }))}
                            className={selectClass}
                        >
                            <option value={1}>1 set</option>
                            <option value={2}>Best of 3 sets</option>
                        </select>
                    </div>
                    <div className="space-y-1">
                        <label className="text-sm font-medium">Games per set</label>
                        <select
                            value={scoring.games}
                            onChange={e => {
                                const g = parseInt(e.target.value, 10);
                                setScoring(s => ({ ...s, games: g, tiebreakAt: g === 4 ? 3 : g }));
                            }}
                            className={selectClass}
                        >
                            <option value={6}>6 games (tiebreak 6-6)</option>
                            <option value={4}>4 games (tiebreak 3-3, Fast4)</option>
                            <option value={8}>8-game pro set (tiebreak 8-8)</option>
                        </select>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 md:col-span-2 text-sm">
                        <label className="inline-flex items-center gap-2">
                            <input type="checkbox" checked={scoring.noAd} onChange={e => setScoring(s => ({ ...s, noAd: e.target.checked }))} />
                            No-ad (deciding point at deuce)
                        </label>
                        {scoring.setsToWin > 1 && (
                            <label className="inline-flex items-center gap-2">
                                <input type="checkbox" checked={scoring.matchTiebreak} onChange={e => setScoring(s => ({ ...s, matchTiebreak: e.target.checked }))} />
                                Match tiebreak to 10 instead of a 3rd set
                            </label>
                        )}
                        <label className="inline-flex items-center gap-2">
                            Points per win
                            <Input type="number" min={1} max={10} className="h-8 w-16" value={pointsForWin} onChange={e => setPointsForWin(Math.max(1, parseInt(e.target.value, 10) || 1))} />
                        </label>
                    </div>
                    <p className="text-xs text-muted-foreground md:col-span-2">{describeScoring(scoring)}.</p>
                    <div className="space-y-1 md:col-span-2">
                        <label className="text-sm font-medium">Notes (shown on the public page)</label>
                        <Input placeholder="Warm-up 5 minutes, bring water…" value={notes} onChange={e => setNotes(e.target.value)} />
                    </div>
                </CardContent>
            </Card>

            {/* Pairs */}
            <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0">
                    <CardTitle className="text-lg">{isDoubles ? 'Pairs' : 'Players'} ({pairs.length})</CardTitle>
                    <Button variant="outline" size="sm" onClick={() => setPairs(prev => [...prev, emptyPair()])}>
                        <Plus className="h-4 w-4 mr-1" /> Add {isDoubles ? 'pair' : 'player'}
                    </Button>
                </CardHeader>
                <CardContent className="space-y-3">
                    {pairs.map((p, i) => (
                        <div key={i} className="flex items-start gap-2 sm:gap-3 rounded-lg border p-2 sm:p-3">
                            <span className="mt-2.5 w-7 shrink-0 text-center text-sm font-bold text-[#132d24]">#{i + 1}</span>
                            <div className={cn('grid flex-1 gap-2', isDoubles && 'sm:grid-cols-2')}>
                                <PlayerSlot slot={p.p1} players={players} taken={takenIds} onChange={patch => updatePair(i, 'p1', patch)} />
                                {isDoubles && <PlayerSlot slot={p.p2} players={players} taken={takenIds} onChange={patch => updatePair(i, 'p2', patch)} placeholder="Select partner…" />}
                            </div>
                            <Button variant="ghost" size="icon" onClick={() => removePair(i)} title="Remove">
                                <Trash2 className="h-4 w-4 text-gray-400" />
                            </Button>
                        </div>
                    ))}
                </CardContent>
            </Card>

            {/* Schedule */}
            <Card>
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
                    <CardTitle className="text-lg">Schedule ({games.length} matches)</CardTitle>
                    <div className="flex flex-wrap gap-2">
                        {games.length > 0 && (
                            <Button variant="outline" size="sm" onClick={fillTimes}>Fill times from first match</Button>
                        )}
                        <Button size="sm" onClick={handleGenerate} disabled={pairs.length < 2}>
                            <Shuffle className="h-4 w-4 mr-1" /> Generate round robin
                        </Button>
                    </div>
                </CardHeader>
                <CardContent className="space-y-3">
                    {games.length === 0 ? (
                        <p className="text-sm text-muted-foreground">
                            Generate builds {pairs.length >= 2 ? `${(pairs.length * (pairs.length - 1)) / 2} matches in ${pairs.length % 2 ? pairs.length : pairs.length - 1} rounds` : 'the rounds'}
                            {pairs.length % 2 ? ', with one pair resting each round' : ''}, ordered so pairs rarely play twice in a row. You can edit everything afterwards.
                        </p>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead className="text-xs text-muted-foreground">
                                    <tr>
                                        <th className="px-1 py-1 text-left">#</th>
                                        <th className="px-1 py-1 text-left">Round</th>
                                        <th className="px-1 py-1 text-left">Time</th>
                                        <th className="px-1 py-1 text-left">Court</th>
                                        <th className="px-1 py-1 text-left">Side A</th>
                                        <th className="px-1 py-1 text-left">Side B</th>
                                        <th />
                                    </tr>
                                </thead>
                                <tbody>
                                    {games.map((g, i) => (
                                        <tr key={i} className="border-t">
                                            <td className="px-1 py-1 font-medium">{i + 1}</td>
                                            <td className="px-1 py-1 w-16">
                                                <Input type="number" min={1} className="h-8 w-14" value={g.round} onChange={e => updateGame(i, { round: Math.max(1, parseInt(e.target.value, 10) || 1) })} />
                                            </td>
                                            <td className="px-1 py-1 w-28">
                                                <Input type="time" className="h-8" value={g.time} onChange={e => updateGame(i, { time: e.target.value })} />
                                            </td>
                                            <td className="px-1 py-1 w-16">
                                                <Input className="h-8 w-14" value={g.court} onChange={e => updateGame(i, { court: e.target.value })} />
                                            </td>
                                            {(['seedA', 'seedB'] as const).map(key => (
                                                <td key={key} className="px-1 py-1 min-w-[160px]">
                                                    <select className={cn(selectClass, 'h-8')} value={g[key]} onChange={e => updateGame(i, { [key]: parseInt(e.target.value, 10) })}>
                                                        <option value={0}>Choose…</option>
                                                        {seeds.map(s => (
                                                            <option key={s} value={s}>#{s} {pairName(s)}</option>
                                                        ))}
                                                    </select>
                                                </td>
                                            ))}
                                            <td className="px-1 py-1 whitespace-nowrap">
                                                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => moveGame(i, -1)} title="Earlier"><ArrowUp className="h-3.5 w-3.5" /></Button>
                                                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => moveGame(i, 1)} title="Later"><ArrowDown className="h-3.5 w-3.5" /></Button>
                                                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => removeGame(i)} title="Remove"><Trash2 className="h-3.5 w-3.5 text-gray-400" /></Button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                    <Button variant="outline" size="sm" onClick={addGame}>
                        <Plus className="h-4 w-4 mr-1" /> Add match
                    </Button>
                    {issues.length > 0 && games.length > 0 && (
                        <ul className="space-y-1 text-sm">
                            {issues.map(issue => (
                                <li key={issue.message} className={issue.level === 'error' ? 'text-red-700' : 'text-yellow-800'}>
                                    {issue.level === 'error' ? '✕' : '!'} {issue.message}
                                </li>
                            ))}
                        </ul>
                    )}
                </CardContent>
            </Card>

            {submitError && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{submitError}</div>}

            <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 border-t bg-white/95 px-4 py-3 backdrop-blur lg:static lg:border-0 lg:bg-transparent lg:p-0">
                <div className="mx-auto flex max-w-4xl items-center justify-between gap-3">
                <p className={cn('text-xs leading-snug', validation.length ? 'text-muted-foreground' : 'text-green-700 font-medium')}>{validation[0] || 'Ready to create.'}</p>
                <Button size="lg" className="shrink-0" onClick={handleSave} disabled={validation.length > 0 || createTournament.isPending}>
                    {createTournament.isPending ? 'Creating…' : 'Create tournament'}
                </Button>
                </div>
            </div>
        </div>
    );
}
