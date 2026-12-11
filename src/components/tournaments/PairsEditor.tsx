import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { usePlayers } from '@/hooks/usePlayers';
import { useUpdatePair } from '@/hooks/useTournaments';
import { PairName } from '@/components/tournaments/TournamentViews';
import {
    PlayerSlot,
    Slot,
    slotFilled,
    slotToPlayer,
} from '@/components/tournaments/PlayerSlot';
import type { TournamentBundle, TournamentPair } from '@/services/tournamentService';
import { cn } from '@/lib/utils';

/** Pairs: rename / swap players (also updates every match of the pair). */
export default function PairsEditor({ bundle }: { bundle: TournamentBundle }) {
    const { data: players = [] } = usePlayers();
    const updatePair = useUpdatePair();
    const [editing, setEditing] = useState<number | null>(null);
    const [slots, setSlots] = useState<[Slot, Slot]>([{ playerId: '', guestName: '' }, { playerId: '', guestName: '' }]);
    const [error, setError] = useState<string | null>(null);
    const isDoubles = bundle.tournament.format === 'doubles';

    const start = (p: TournamentPair) => {
        const toSlot = (id: number | null, name: string | null): Slot =>
            id ? { playerId: String(id), guestName: '' } : { playerId: '', guestName: name || '' };
        setSlots([toSlot(p.player1_id, p.player1_name), toSlot(p.player2_id, p.player2_name)]);
        setEditing(p.id);
        setError(null);
    };

    const save = (p: TournamentPair) => {
        const needed = isDoubles ? slots : [slots[0]];
        if (!needed.every(slotFilled)) return setError('Fill in every player.');
        const a = slotToPlayer(slots[0], players);
        const b = isDoubles ? slotToPlayer(slots[1], players) : null;
        const otherIds = new Set(
            bundle.pairs.filter(x => x.id !== p.id).flatMap(x => [x.player1_id, x.player2_id]).filter(Boolean)
        );
        if ((a.id && otherIds.has(a.id)) || (b?.id && otherIds.has(b.id))) return setError('That player is already in another pair.');
        updatePair.mutate(
            {
                pair: { ...p, player1_id: a.id, player1_name: a.name, player2_id: b?.id ?? null, player2_name: b?.name ?? null },
                matches: bundle.matches,
            },
            { onSuccess: () => setEditing(null), onError: (e: any) => setError(e?.message || 'Could not save') }
        );
    };

    return (
        <Card>
            <CardContent className="pt-6 space-y-2">
                {bundle.pairs.map(p => {
                    const played = bundle.matches.filter(m => m.status === 'completed' && (m.pair_a_id === p.id || m.pair_b_id === p.id)).length;
                    const total = bundle.matches.filter(m => m.pair_a_id === p.id || m.pair_b_id === p.id).length;
                    return (
                        <div key={p.id} className="rounded-lg border p-3">
                            {editing === p.id ? (
                                <div className="space-y-2">
                                    <div className={cn('grid gap-2', isDoubles && 'sm:grid-cols-2')}>
                                        <PlayerSlot slot={slots[0]} players={players} onChange={patch => setSlots(s => [{ ...s[0], ...patch }, s[1]])} />
                                        {isDoubles && (
                                            <PlayerSlot slot={slots[1]} players={players} onChange={patch => setSlots(s => [s[0], { ...s[1], ...patch }])} placeholder="Select partner…" />
                                        )}
                                    </div>
                                    {error && <p className="text-sm text-red-700">{error}</p>}
                                    <div className="flex gap-2">
                                        <Button size="sm" onClick={() => save(p)} disabled={updatePair.isPending}>{updatePair.isPending ? 'Saving…' : 'Save'}</Button>
                                        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                                    </div>
                                </div>
                            ) : (
                                <div className="flex items-center gap-3">
                                    <PairName pair={p} className="flex-1 font-medium" />
                                    <span className="text-xs text-muted-foreground">
                                        {[p.player1_id, p.player2_id].filter(Boolean).length < (isDoubles ? 2 : 1) ? 'has guests (not rated) · ' : ''}
                                        {played}/{total} played
                                    </span>
                                    <Button size="sm" variant="ghost" onClick={() => start(p)}>
                                        <Pencil className="h-4 w-4" />
                                    </Button>
                                </div>
                            )}
                        </div>
                    );
                })}
                <p className="text-xs text-muted-foreground">Changing a player updates every match of that pair, including results already entered.</p>
            </CardContent>
        </Card>
    );
}
