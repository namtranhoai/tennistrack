import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useMatch, useUpdateMatch, type MatchPlayerChange } from '@/hooks/useMatches';
import { useCanEditMatch } from '@/hooks/useTeamRole';
import { usePlayers } from '@/hooks/usePlayers';
import { PlayerSlot, emptySlot, slotFilled, slotToPlayer, type Slot } from '@/components/tournaments/PlayerSlot';
import { fromLocalInput, toLocalInput } from '@/lib/utils';
import type { MatchDetails } from '@/types/extended';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ArrowLeft } from 'lucide-react';
import { useForm } from 'react-hook-form';

export default function MatchEditPage() {
    const { id } = useParams<{ id: string }>();
    const matchId = parseInt(id || '0');
    const { data: match, isLoading } = useMatch(matchId);
    const canEditMatch = useCanEditMatch();

    if (isLoading) return <div className="p-8">{tr('Loading...')}</div>;
    if (!match) return <div className="p-8">{tr('Match not found')}</div>;
    if (!canEditMatch(match)) return <div className="p-8">{tr('Only the person who entered this match or a team admin can change it.')}</div>;
    return <MatchEditForm key={match.match_id} match={match} />;
}

type Side = 'A' | 'B';
interface PlayerField {
    side: Side;
    role: string;
    /** The player's current row in the match, if there is one */
    row: MatchDetails['match_players'][number] | undefined;
    slot: Slot;
}

function playerFields(match: MatchDetails): PlayerField[] {
    return (['A', 'B'] as const).flatMap(side => {
        const rows = match.match_players
            .filter(mp => mp.side === side)
            .sort((a, b) => a.match_player_id - b.match_player_id);
        const count = Math.max(rows.length, match.format === 'doubles' ? 2 : 1);
        return Array.from({ length: count }, (_, i): PlayerField => {
            const row = rows[i];
            return {
                side,
                role: row?.role ?? (side === 'A' ? (i === 0 ? 'player' : 'partner') : `opponent_${i + 1}`),
                row,
                slot: row
                    ? { playerId: row.player_id ? String(row.player_id) : '', guestName: row.player_id ? '' : row.display_name }
                    : emptySlot(),
            };
        });
    });
}

function MatchEditForm({ match }: { match: MatchDetails }) {
    const matchId = match.match_id;
    const navigate = useNavigate();
    const updateMatch = useUpdateMatch();
    const { data: teamPlayers = [] } = usePlayers();
    const [fields, setFields] = useState(() => playerFields(match));
    const [playersError, setPlayersError] = useState<string | null>(null);

    const { register, handleSubmit, watch } = useForm({
        defaultValues: {
            match_date: match.match_date,
            location: match.location || '',
            surface: match.surface,
            final_result: match.final_result || '',
            score_line: match.score_line || '',
            tournament_name: match.tournament_name || '',
            weather: match.weather || '',
            notes: match.notes || '',
            status: match.status || 'scheduled',
            started_at: toLocalInput(match.started_at),
            completed_at: toLocalInput(match.completed_at),
        },
    });

    const matchStatus = watch('status');
    const taken = new Set(fields.map(f => f.slot.playerId).filter(Boolean));

    const setSlot = (index: number, patch: Partial<Slot>) => {
        setPlayersError(null);
        setFields(prev => prev.map((f, i) => (i === index ? { ...f, slot: { ...f.slot, ...patch } } : f)));
    };

    /** The rows to save, or null when a player was cleared. */
    const changedPlayers = (): MatchPlayerChange[] | null => {
        const changes: MatchPlayerChange[] = [];
        for (const { side, role, row, slot } of fields) {
            if (!slotFilled(slot)) {
                if (row) return null;
                continue;
            }
            const { id, name } = slotToPlayer(slot, teamPlayers);
            if (row && row.player_id === id && (id !== null || row.display_name === name)) continue;
            changes.push({
                match_player_id: row?.match_player_id,
                player_id: id,
                display_name: name,
                side,
                role,
                is_tracked: side === 'A',
            });
        }
        return changes;
    };

    const onSubmit = (data: any) => {
        const players = changedPlayers();
        if (!players) {
            setPlayersError(tr('Choose a player for every place, or enter a guest name.'));
            return;
        }
        // An untouched time keeps its seconds: they order matches of the same day for Elo
        const timestamp = (value: string | undefined, saved: string | null) =>
            value && value === toLocalInput(saved) ? saved : fromLocalInput(value);
        const updates = {
            ...data,
            final_result: data.final_result || null,
            started_at: timestamp(data.started_at, match.started_at),
            completed_at: timestamp(data.completed_at, match.completed_at),
        };

        updateMatch.mutate(
            { matchId, updates, players },
            {
                onSuccess: () => {
                    navigate(`/dashboard/matches/${matchId}`);
                },
                onError: (error) => {
                    console.error('Failed to update match:', error);
                }
            }
        );
    };

    return (
        <div className="max-w-3xl mx-auto space-y-8 pb-12">
            <div className="flex items-center space-x-4">
                <Button variant="ghost" size="icon" onClick={() => navigate(`/dashboard/matches/${matchId}`)}>
                    <ArrowLeft className="h-4 w-4" />
                </Button>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">{tr('Edit Match')}</h2>
            </div>

            <form onSubmit={handleSubmit(onSubmit)} className="space-y-8">
                <div className="rounded-xl border bg-card text-card-foreground shadow-sm p-6 space-y-6">
                    <h3 className="font-semibold text-lg">{tr('Match Information')}</h3>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="space-y-2">
                            <label className="text-sm font-medium">{tr('Date')}</label>
                            <Input type="date" {...register('match_date')} />
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium">{tr('Location')}</label>
                            <Input {...register('location')} placeholder={tr('e.g. Melbourne Park')} />
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium">{tr('Surface')}</label>
                            <select {...register('surface')} className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
                                <option value="hard">{tr('Hard')}</option>
                                <option value="clay">{tr('Clay')}</option>
                                <option value="grass">{tr('Grass')}</option>
                                <option value="carpet">{tr('Carpet')}</option>
                            </select>
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium">{tr('Result')}</label>
                            <select {...register('final_result')} className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
                                <option value="">{tr('No result yet')}</option>
                                <option value="win">{tr('Win')}</option>
                                <option value="loss">{tr('Loss')}</option>
                                <option value="retired">{tr('Retired')}</option>
                            </select>
                        </div>

                        <div className="space-y-2 md:col-span-2">
                            <label className="text-sm font-medium">{tr('Score Line')}</label>
                            <Input {...register('score_line')} placeholder="e.g. 6-4 3-6 7-5" />
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium">{tr('Tournament')}</label>
                            <Input {...register('tournament_name')} placeholder={tr('Optional')} />
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium">{tr('Weather')}</label>
                            <Input {...register('weather')} placeholder={tr('Optional')} />
                        </div>

                        <div className="space-y-2 md:col-span-2">
                            <label className="text-sm font-medium">{tr('Notes')}</label>
                            <textarea
                                {...register('notes')}
                                className="flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                placeholder={tr('Optional match notes')}
                            />
                        </div>
                    </div>
                </div>

                {/* Players */}
                <div className="rounded-xl border bg-card text-card-foreground shadow-sm p-6 space-y-4">
                    <h3 className="font-semibold text-lg">{tr('Players')}</h3>
                    {match.tournament_id != null ? (
                        <p className="text-sm text-muted-foreground">
                            {tr('This match belongs to a tournament.')}{' '}
                            <Link to={`/dashboard/tournaments/${match.tournament_id}`} className="font-medium text-foreground underline">
                                {tr('Change its players there')}
                            </Link>.
                        </p>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            {(['A', 'B'] as const).map(side => (
                                <fieldset key={side} className="space-y-2">
                                    <legend className="text-sm font-medium">{side === 'A' ? tr('Your Team') : tr('Opponents')}</legend>
                                    {fields.map((f, i) => f.side === side && (
                                        <PlayerSlot
                                            key={i}
                                            slot={f.slot}
                                            players={teamPlayers}
                                            taken={taken}
                                            onChange={patch => setSlot(i, patch)}
                                        />
                                    ))}
                                </fieldset>
                            ))}
                        </div>
                    )}
                    {playersError && <p role="alert" className="text-sm text-red-600">{playersError}</p>}
                </div>

                {/* Match Status & Timing */}
                <div className="rounded-xl border bg-card text-card-foreground shadow-sm p-6 space-y-6">
                    <h3 className="font-semibold text-lg">{tr('Match Status & Timing')}</h3>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="space-y-2">
                            <label className="text-sm font-medium">{tr('Match Status')}</label>
                            <select
                                {...register('status')}
                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                            >
                                <option value="scheduled">{tr('Scheduled (Not Started)')}</option>
                                <option value="in_progress">{tr('In Progress')}</option>
                                <option value="completed">{tr('Completed')}</option>
                            </select>
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium">{tr('Started At (Optional)')}</label>
                            <Input
                                type="datetime-local"
                                {...register('started_at')}
                                disabled={matchStatus === 'scheduled'}
                            />
                            <p className="text-xs text-muted-foreground">
                                {matchStatus === 'scheduled' ? tr('Auto-set when match starts') : tr('When the match began')}
                            </p>
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium">{tr('Completed At (Optional)')}</label>
                            <Input
                                type="datetime-local"
                                {...register('completed_at')}
                                disabled={matchStatus !== 'completed'}
                            />
                            <p className="text-xs text-muted-foreground">
                                {matchStatus !== 'completed' ? tr('Only for completed matches') : tr('When the match ended')}
                            </p>
                        </div>
                    </div>
                </div>

                <div className="flex justify-end space-x-4">
                    <Button
                        type="button"
                        variant="outline"
                        onClick={() => navigate(`/dashboard/matches/${matchId}`)}
                    >
                        {tr('Cancel')}
                    </Button>
                    <Button type="submit" disabled={updateMatch.isPending}>
                        {updateMatch.isPending ? tr('Saving...') : tr('Save Changes')}
                    </Button>
                </div>

                {updateMatch.isError && (
                    <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">
                        <p className="font-semibold">{tr('Error updating match')}</p>
                        <p className="text-sm mt-1">{updateMatch.error.message || tr('Please try again.')}</p>
                    </div>
                )}
            </form>
        </div>
    );
}
