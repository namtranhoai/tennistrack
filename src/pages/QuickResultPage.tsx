import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Zap, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { usePlayers } from '@/hooks/usePlayers';
import { useCreateMatch } from '@/hooks/useMatches';
import { useEloRules } from '@/hooks/useRatings';
import { useTeamId } from '@/hooks/useTeamId';
import { buildEloInputs, fetchTeamMatchesForElo } from '@/services/ratingService';
import { computeRatingHistory, EloMatchInput, toISODate } from '@/lib/elo';
import { RatingDelta, formatRating } from '@/components/rankings/RatingBits';
import { cn } from '@/lib/utils';

type Format = 'singles' | 'doubles';
type Side = 'A' | 'B';

/** A slot is either a team player ("p:<id>") or a guest name. */
interface Slot {
    playerId: string;
    guestName: string;
}

const emptySlot = (): Slot => ({ playerId: '', guestName: '' });

interface ParsedSet {
    a: number;
    b: number;
    tiebreak: string | null;
}

/** Parses "6-4 3-6 10-8", "6/4, 7-6(5)" … */
function parseScore(score: string): { sets: ParsedSet[]; error: string | null } {
    const trimmed = score.trim();
    if (!trimmed) return { sets: [], error: null };
    const parts = trimmed.split(/[\s,;]+/).filter(Boolean);
    const sets: ParsedSet[] = [];
    for (const part of parts) {
        const m = part.match(/^(\d{1,2})\s*[-/:]\s*(\d{1,2})(?:\((\d{1,2})\))?$/);
        if (!m) return { sets: [], error: `Cannot read "${part}". Use a format like 6-4 3-6 10-8` };
        sets.push({ a: parseInt(m[1], 10), b: parseInt(m[2], 10), tiebreak: m[3] ?? null });
    }
    return { sets, error: null };
}

export default function QuickResultPage() {
    const navigate = useNavigate();
    const teamId = useTeamId();
    const { data: players } = usePlayers();
    const { data: rules } = useEloRules();
    const createMatch = useCreateMatch();

    const { data: teamMatches } = useQuery({
        queryKey: ['matches', 'elo', teamId],
        queryFn: () => fetchTeamMatchesForElo(teamId!),
        enabled: !!teamId,
    });

    const [format, setFormat] = useState<Format>('singles');
    const [sideA, setSideA] = useState<Slot[]>([emptySlot(), emptySlot()]);
    const [sideB, setSideB] = useState<Slot[]>([emptySlot(), emptySlot()]);
    const [winner, setWinner] = useState<Side | null>(null);
    const [score, setScore] = useState('');
    const [date, setDate] = useState(toISODate(new Date()));
    const [venue, setVenue] = useState('');
    const [surface, setSurface] = useState('hard');
    const [submitError, setSubmitError] = useState<string | null>(null);

    const slotsPerSide = format === 'doubles' ? 2 : 1;
    const activeA = sideA.slice(0, slotsPerSide);
    const activeB = sideB.slice(0, slotsPerSide);

    const playerName = (id: number) => players?.find(p => p.player_id === id)?.full_name || `Player ${id}`;
    const slotId = (s: Slot) => (s.playerId ? parseInt(s.playerId, 10) : null);
    const slotFilled = (s: Slot) => !!s.playerId || !!s.guestName.trim();
    const slotLabel = (s: Slot) => (s.playerId ? playerName(parseInt(s.playerId, 10)) : s.guestName.trim());

    const parsed = useMemo(() => parseScore(score), [score]);

    const validation = useMemo(() => {
        const errors: string[] = [];
        const warnings: string[] = [];
        if (![...activeA, ...activeB].every(slotFilled)) errors.push('Fill in every player (team player or guest name).');
        const ids = [...activeA, ...activeB].map(slotId).filter((x): x is number => x != null);
        if (new Set(ids).size !== ids.length) errors.push('The same player is selected twice.');
        if (!activeA.some(s => s.playerId) && !activeB.some(s => s.playerId)) errors.push('At least one team player is needed.');
        if (!winner) errors.push('Choose the winning side.');
        if (!date) errors.push('Choose a date.');
        if (parsed.error) errors.push(parsed.error);
        if (winner && parsed.sets.length > 0) {
            const aSets = parsed.sets.filter(s => s.a > s.b).length;
            const bSets = parsed.sets.filter(s => s.b > s.a).length;
            const scoreWinner: Side | null = aSets > bSets ? 'A' : bSets > aSets ? 'B' : null;
            if (scoreWinner && scoreWinner !== winner) warnings.push('The score suggests the other side won. Score is read from side A\'s point of view.');
        }
        return { errors, warnings };
    }, [activeA, activeB, winner, date, parsed]);

    // Elo preview: replay the whole team history with this match inserted at its date
    const preview = useMemo(() => {
        if (!rules || !teamMatches || !winner) return null;
        if (![...activeA, ...activeB].every(slotFilled)) return null;
        const hypothetical: EloMatchInput = {
            match_id: -1,
            match_date: date,
            order_key: '￿', // after every other match that day
            format,
            winner,
            sideA: activeA.map(slotId),
            sideB: activeB.map(slotId),
        };
        const ids = [...hypothetical.sideA, ...hypothetical.sideB].filter((x): x is number => x != null);
        if (new Set(ids).size !== ids.length) return null;
        const events = computeRatingHistory([...buildEloInputs(teamMatches), hypothetical], rules);
        return events.filter(e => e.match_id === -1);
    }, [rules, teamMatches, winner, activeA, activeB, date, format]);

    const updateSlot = (side: Side, index: number, patch: Partial<Slot>) => {
        const setter = side === 'A' ? setSideA : setSideB;
        setter(prev => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)));
    };

    const handleSubmit = () => {
        setSubmitError(null);
        if (validation.errors.length > 0 || !winner) return;

        const toPlayers = (slots: Slot[], side: Side) =>
            slots.map((s, i) => ({
                player_id: slotId(s),
                display_name: slotLabel(s) || (side === 'A' ? `Player ${i + 1}` : `Opponent ${i + 1}`),
                side,
                role: side === 'A' ? (i === 0 ? 'player' : 'partner') : `opponent_${i + 1}`,
                is_tracked: side === 'A',
            }));

        const now = new Date().toISOString();
        createMatch.mutate(
            {
                match: {
                    match_date: date,
                    location: venue.trim() || null,
                    surface,
                    format,
                    final_result: winner === 'A' ? 'win' : 'loss',
                    score_line: score.trim() || null,
                    match_type: 'quick',
                    status: 'completed',
                    completed_at: now,
                },
                players: [...toPlayers(activeA, 'A'), ...toPlayers(activeB, 'B')] as any,
                sets: parsed.sets.map((s, i) => ({
                    set: {
                        set_number: i + 1,
                        games_side_a: s.a,
                        games_side_b: s.b,
                        tiebreak_played: s.tiebreak != null || (Math.max(s.a, s.b) === 7 && Math.min(s.a, s.b) === 6),
                        tiebreak_score: s.tiebreak,
                        notes: null,
                    },
                    techStats: [],
                    tacticalStats: [],
                    pmStats: [],
                })),
            },
            {
                onSuccess: () => navigate('/dashboard/rankings'),
                onError: (err: any) => setSubmitError(err?.message || 'Failed to save the result'),
            }
        );
    };

    return (
        <div className="max-w-3xl mx-auto space-y-6 pb-12">
            <div className="flex items-center space-x-4">
                <Button variant="ghost" size="icon" onClick={() => navigate(-1)}>
                    <ArrowLeft className="h-4 w-4" />
                </Button>
                <div>
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2">
                        <Zap className="h-7 w-7 text-[#a3cf08]" /> Quick Result
                    </h2>
                    <p className="text-sm text-muted-foreground">Record a finished match in a few taps. Elo updates automatically.</p>
                </div>
            </div>

            <Card>
                <CardContent className="pt-6 space-y-6">
                    {/* Format */}
                    <div className="space-y-2">
                        <label className="text-sm font-medium">Format</label>
                        <div className="grid grid-cols-2 gap-2">
                            {(['singles', 'doubles'] as Format[]).map(f => (
                                <button
                                    key={f}
                                    type="button"
                                    onClick={() => setFormat(f)}
                                    className={cn(
                                        'h-10 rounded-md border text-sm font-medium capitalize transition-colors',
                                        format === f ? 'bg-[#132d24] text-white border-[#132d24]' : 'bg-white hover:bg-gray-50'
                                    )}
                                >
                                    {f}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Sides */}
                    <div className="grid gap-4 md:grid-cols-2">
                        {(['A', 'B'] as Side[]).map(side => {
                            const slots = side === 'A' ? activeA : activeB;
                            const isWinner = winner === side;
                            return (
                                <div
                                    key={side}
                                    className={cn(
                                        'rounded-lg border-2 p-4 space-y-3 transition-colors',
                                        isWinner ? 'border-green-500 bg-green-50' : winner ? 'border-red-200' : 'border-gray-200'
                                    )}
                                >
                                    <div className="flex items-center justify-between">
                                        <span className="font-semibold">Side {side}</span>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant={isWinner ? 'default' : 'outline'}
                                            onClick={() => setWinner(side)}
                                        >
                                            <Trophy className="h-4 w-4 mr-1" /> {isWinner ? 'Winner' : 'Set as winner'}
                                        </Button>
                                    </div>
                                    {slots.map((slot, i) => (
                                        <div key={i} className="space-y-1">
                                            <select
                                                value={slot.playerId}
                                                onChange={e => updateSlot(side, i, { playerId: e.target.value })}
                                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                            >
                                                <option value="">{side === 'A' ? 'Select player…' : 'Select player or type a guest below…'}</option>
                                                {players?.map(p => (
                                                    <option key={p.player_id} value={p.player_id}>
                                                        {p.full_name}
                                                    </option>
                                                ))}
                                            </select>
                                            {!slot.playerId && (
                                                <Input
                                                    placeholder="…or guest name (not rated)"
                                                    value={slot.guestName}
                                                    onChange={e => updateSlot(side, i, { guestName: e.target.value })}
                                                />
                                            )}
                                        </div>
                                    ))}
                                </div>
                            );
                        })}
                    </div>

                    {/* Score / date / venue */}
                    <div className="grid gap-4 md:grid-cols-2">
                        <div className="space-y-2 md:col-span-2">
                            <label className="text-sm font-medium">Score (side A first)</label>
                            <Input placeholder="6-4 3-6 10-8" value={score} onChange={e => setScore(e.target.value)} />
                            {parsed.sets.length > 0 && !parsed.error && (
                                <p className="text-xs text-muted-foreground">
                                    {parsed.sets.length} set{parsed.sets.length > 1 ? 's' : ''}: {parsed.sets.map(s => `${s.a}-${s.b}${s.tiebreak ? `(${s.tiebreak})` : ''}`).join(', ')}
                                </p>
                            )}
                        </div>
                        <div className="space-y-2">
                            <label className="text-sm font-medium">Date</label>
                            <Input type="date" value={date} onChange={e => setDate(e.target.value)} />
                        </div>
                        <div className="space-y-2">
                            <label className="text-sm font-medium">Venue</label>
                            <Input placeholder="Court / club" value={venue} onChange={e => setVenue(e.target.value)} />
                        </div>
                        <div className="space-y-2">
                            <label className="text-sm font-medium">Surface</label>
                            <select
                                value={surface}
                                onChange={e => setSurface(e.target.value)}
                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                            >
                                <option value="hard">Hard</option>
                                <option value="clay">Clay</option>
                                <option value="grass">Grass</option>
                                <option value="carpet">Carpet</option>
                            </select>
                        </div>
                    </div>
                </CardContent>
            </Card>

            {/* Elo preview */}
            <Card>
                <CardHeader>
                    <CardTitle className="text-lg">Elo preview</CardTitle>
                </CardHeader>
                <CardContent>
                    {!preview ? (
                        <p className="text-sm text-muted-foreground">Pick the players and the winner to see how ratings will change.</p>
                    ) : preview.length === 0 ? (
                        <p className="text-sm text-muted-foreground">No team players in this match, so no rating changes.</p>
                    ) : (
                        <div className="divide-y">
                            {preview.map(e => (
                                <div key={e.player_id} className="flex items-center justify-between py-2 text-sm">
                                    <span className="font-medium">
                                        {playerName(e.player_id)}
                                        <span className={cn('ml-2 text-xs', e.result === 'win' ? 'text-green-600' : 'text-red-600')}>
                                            {e.result === 'win' ? 'W' : 'L'}
                                        </span>
                                    </span>
                                    <span className="tabular-nums">
                                        {formatRating(e.rating_before)} → <strong>{formatRating(e.rating_after)}</strong>{' '}
                                        (<RatingDelta value={e.delta} />)
                                    </span>
                                </div>
                            ))}
                            {[...activeA, ...activeB].filter(s => !s.playerId && s.guestName.trim()).map((s, i) => (
                                <div key={`g${i}`} className="flex items-center justify-between py-2 text-sm text-muted-foreground">
                                    <span>{s.guestName.trim()} (guest)</span>
                                    <span>not rated</span>
                                </div>
                            ))}
                        </div>
                    )}
                </CardContent>
            </Card>

            {validation.warnings.map(w => (
                <div key={w} className="rounded-md border border-yellow-300 bg-yellow-50 p-3 text-sm text-yellow-800">{w}</div>
            ))}
            {submitError && (
                <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{submitError}</div>
            )}

            <div className="flex items-center justify-between gap-4">
                <p className="text-xs text-muted-foreground">
                    {validation.errors[0] || 'Ready to save.'}
                </p>
                <Button onClick={handleSubmit} disabled={validation.errors.length > 0 || createMatch.isPending}>
                    {createMatch.isPending ? 'Saving…' : 'Save result'}
                </Button>
            </div>
        </div>
    );
}
