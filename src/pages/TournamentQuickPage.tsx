import { tr } from '@/lib/i18n';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ClipboardPaste, Plus, Trash2, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { usePlayers } from '@/hooks/usePlayers';
import { useCreateQuickTournament } from '@/hooks/useTournaments';
import {
    checkSchedule,
    DEFAULT_SCORING,
    parseScheduleText,
    ScheduledGame,
    TournamentScoring,
} from '@/lib/tournament';
import { toISODate } from '@/lib/elo';
import { emptySlot, PlayerSlot, Slot, slotFilled, slotFromName, slotToPlayer } from '@/components/tournaments/PlayerSlot';
import { cn } from '@/lib/utils';
import { ScoringFields } from '@/components/tournaments/EventForm';
import ScheduleEditor from '@/components/tournaments/ScheduleEditor';
import { cleanInfo, EMPTY_INFO, TournamentInfoFields } from '@/components/tournaments/TournamentInfo';
import { useTeamId } from '@/hooks/useTeamId';

type Format = 'singles' | 'doubles';

interface PairDraft {
    p1: Slot;
    p2: Slot;
}

const emptyPair = (): PairDraft => ({ p1: emptySlot(), p2: emptySlot() });
const selectClass = 'flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm';

export default function TournamentQuickPage() {
    const navigate = useNavigate();
    const { data: players = [] } = usePlayers();
    const createTournament = useCreateQuickTournament();
    const teamId = useTeamId();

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
    const [info, setInfo] = useState(EMPTY_INFO);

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
        if (!p) return tr('Pair {seed}', { seed });
        const a = slotFilled(p.p1) ? slotToPlayer(p.p1, players).name : '?';
        if (!isDoubles) return a;
        const b = slotFilled(p.p2) ? slotToPlayer(p.p2, players).name : '?';
        return `${a} & ${b}`;
    };

    const issues = useMemo(() => checkSchedule(games, seeds, courts), [games, seeds.length, courts]); // eslint-disable-line react-hooks/exhaustive-deps

    const validation = useMemo(() => {
        const errors: string[] = [];
        if (!name.trim()) errors.push(tr('Give the tournament a name.'));
        if (!date) errors.push(tr('Choose a date.'));
        if (pairs.length < 2) errors.push(tr('Add at least 2 pairs.'));
        const slots = pairs.flatMap(p => (isDoubles ? [p.p1, p.p2] : [p.p1]));
        if (!slots.every(slotFilled)) errors.push(tr('Fill in every {x}.', { x: isDoubles ? tr('pair') : tr('player') }));
        const ids = slots.filter(s => s.playerId).map(s => s.playerId);
        if (new Set(ids).size !== ids.length) errors.push(tr('A player is in two pairs.'));
        if (games.length === 0) errors.push(tr('Create the schedule (Generate, or paste your own).'));
        if (games.some(g => g.seedA > pairs.length || g.seedB > pairs.length)) errors.push(tr('The schedule uses a pair that no longer exists.'));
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
            tr('Read {n} {x} and {n2} matches. {linked} of {n3} names matched team players; the rest are guests (check below).', { n: result.pairs.length, x: doubles ? tr('pairs') : tr('players'), n2: result.games.length, linked, n3: result.pairs.flat().length }),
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
                    ...cleanInfo(info),
                },
                pairs: pairRows,
                games: games.map((g, i) => ({ ...g, matchNo: i + 1 })),
            },
            {
                onSuccess: id => navigate(`/dashboard/tournaments/${id}`),
                onError: (err: any) => setSubmitError(err?.message || tr('Failed to create the tournament')),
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
                        <Trophy className="h-7 w-7 text-[#a3cf08]" /> {tr('Quick round robin')}
                    </h2>
                    <p className="text-sm text-muted-foreground">{tr('One event, pairs already known: every pair plays every other pair once.')}</p>
                </div>
            </div>

            {/* Import */}
            <Card>
                <CardContent className="pt-6 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <p className="font-medium">{tr('Already have a schedule?')}</p>
                            <p className="text-sm text-muted-foreground">{tr('Paste it as text: pairs, rounds, match times are read automatically.')}</p>
                        </div>
                        <Button variant="outline" onClick={() => setShowImport(v => !v)}>
                            <ClipboardPaste className="h-4 w-4 mr-2" /> {tr('Paste schedule')}
                        </Button>
                    </div>
                    {showImport && (
                        <div className="space-y-2">
                            <textarea
                                className="w-full min-h-[200px] rounded-md border border-input bg-background p-3 font-mono text-xs"
                                placeholder={tr('ROUND 1 — Pair 5 rests\n- Match 1 | 7:05\n  Player A & Player B — Player C & Player D\n- Match 2 | 7:30\n  ...')}
                                value={importText}
                                onChange={e => setImportText(e.target.value)}
                            />
                            <Button onClick={handleImport} disabled={!importText.trim()}>{tr('Read schedule')}</Button>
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
                <CardHeader><CardTitle className="text-lg">{tr('Details')}</CardTitle></CardHeader>
                <CardContent className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-1 md:col-span-2">
                        <label className="text-sm font-medium">{tr('Name')}</label>
                        <Input placeholder={tr('Club doubles round robin')} value={name} onChange={e => setName(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                        <label className="text-sm font-medium">{tr('Date')}</label>
                        <Input type="date" value={date} onChange={e => setDate(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                        <label className="text-sm font-medium">{tr('Venue')}</label>
                        <Input placeholder={tr('Club / courts')} value={location} onChange={e => setLocation(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                        <label className="text-sm font-medium">{tr('Format')}</label>
                        <div className="grid grid-cols-2 gap-2">
                            {(['doubles', 'singles'] as Format[]).map(f => (
                                <button
                                    key={tr(f)}
                                    type="button"
                                    onClick={() => setFormat(f)}
                                    className={cn(
                                        'h-9 rounded-md border text-sm font-medium capitalize',
                                        format === f ? 'bg-[#132d24] text-white border-[#132d24]' : 'bg-white hover:bg-gray-50'
                                    )}
                                >
                                    {tr(f)}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="space-y-1">
                        <label className="text-sm font-medium">{tr('Surface')}</label>
                        <select value={surface} onChange={e => setSurface(e.target.value)} className={selectClass}>
                            <option value="hard">{tr('Hard')}</option>
                            <option value="clay">{tr('Clay')}</option>
                            <option value="grass">{tr('Grass')}</option>
                            <option value="carpet">{tr('Carpet')}</option>
                        </select>
                    </div>
                    <div className="space-y-1">
                        <label className="text-sm font-medium">{tr('Courts')}</label>
                        <Input type="number" min={1} max={20} value={courts} onChange={e => setCourts(Math.max(1, parseInt(e.target.value, 10) || 1))} />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                            <label className="text-sm font-medium">{tr('First match')}</label>
                            <Input type="time" value={startTime} onChange={e => setStartTime(e.target.value)} />
                        </div>
                        <div className="space-y-1">
                            <label className="text-sm font-medium">{tr('Minutes / match')}</label>
                            <Input type="number" min={5} max={240} value={slotMinutes} onChange={e => setSlotMinutes(Math.max(5, parseInt(e.target.value, 10) || 30))} />
                        </div>
                    </div>
                    <ScoringFields scoring={scoring} onChange={setScoring} pointsForWin={pointsForWin} onPointsChange={setPointsForWin} />
                    <div className="space-y-1 md:col-span-2">
                        <label className="text-sm font-medium">{tr('Notes (shown on the public page)')}</label>
                        <Input placeholder={tr('Warm-up 5 minutes, bring water…')} value={notes} onChange={e => setNotes(e.target.value)} />
                    </div>
                </CardContent>
            </Card>

            {/* Poster, rules, prizes */}
            {teamId && (
                <Card>
                    <CardHeader>
                        <CardTitle className="text-lg">{tr('Poster & rules')} <span className="text-sm font-normal text-muted-foreground">{tr('(optional, can be added later)')}</span></CardTitle>
                    </CardHeader>
                    <CardContent>
                        <TournamentInfoFields teamId={teamId} value={info} onChange={setInfo} />
                    </CardContent>
                </Card>
            )}

            {/* Pairs */}
            <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0">
                    <CardTitle className="text-lg">{isDoubles ? tr('Pairs') : tr('Players')} ({pairs.length})</CardTitle>
                    <Button variant="outline" size="sm" onClick={() => setPairs(prev => [...prev, emptyPair()])}>
                        <Plus className="h-4 w-4 mr-1" /> {tr('Add {x}', { x: isDoubles ? tr('pair') : tr('player') })}
                    </Button>
                </CardHeader>
                <CardContent className="space-y-3">
                    {pairs.map((p, i) => (
                        <div key={i} className="flex items-start gap-2 sm:gap-3 rounded-lg border p-2 sm:p-3">
                            <span className="mt-2.5 w-7 shrink-0 text-center text-sm font-bold text-[#132d24]">#{i + 1}</span>
                            <div className={cn('grid flex-1 gap-2', isDoubles && 'sm:grid-cols-2')}>
                                <PlayerSlot slot={p.p1} players={players} taken={takenIds} onChange={patch => updatePair(i, 'p1', patch)} />
                                {isDoubles && <PlayerSlot slot={p.p2} players={players} taken={takenIds} onChange={patch => updatePair(i, 'p2', patch)} placeholder={tr('Select partner…')} />}
                            </div>
                            <Button variant="ghost" size="icon" onClick={() => removePair(i)} title={tr('Remove')}>
                                <Trash2 className="h-4 w-4 text-gray-400" />
                            </Button>
                        </div>
                    ))}
                </CardContent>
            </Card>

            <ScheduleEditor
                games={games}
                setGames={setGames}
                pairCount={pairs.length}
                pairName={pairName}
                issues={issues}
                courts={courts}
                startTime={startTime}
                slotMinutes={slotMinutes}
            />

            {submitError && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{submitError}</div>}

            <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 border-t bg-white/95 px-4 py-3 backdrop-blur lg:static lg:border-0 lg:bg-transparent lg:p-0">
                <div className="mx-auto flex max-w-4xl items-center justify-between gap-3">
                <p className={cn('text-xs leading-snug', validation.length ? 'text-muted-foreground' : 'text-green-700 font-medium')}>{validation[0] || tr('Ready to create.')}</p>
                <Button size="lg" className="shrink-0" onClick={handleSave} disabled={validation.length > 0 || createTournament.isPending}>
                    {createTournament.isPending ? tr('Creating…') : tr('Create tournament')}
                </Button>
                </div>
            </div>
        </div>
    );
}
