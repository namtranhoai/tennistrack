import { dateLocale, tr } from '@/lib/i18n';
import { parseLocalDate } from '@/lib/utils';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useDeleteMatch, useMatch } from '@/hooks/useMatches';
import { useCreateSet, useDeleteSet } from '@/hooks/useSetStats';
import { Button } from '@/components/ui/button';
import { ArrowLeft, Calendar, MapPin, Trophy, Edit, Plus, Trash2, BarChart3, Users } from 'lucide-react';
import { useState, useEffect } from 'react';
import SetStatsEditor from '@/components/matches/SetStatsEditor';
import SetStatsSummary from '@/components/matches/SetStatsSummary';
import { ResultConfirmation } from '@/components/matches/ResultConfirmation';
import { useCanEditMatch, useTeamRole } from '@/hooks/useTeamRole';

export default function MatchDetailPage() {
    const { isAdmin } = useTeamRole();
    const canEditMatch = useCanEditMatch();
    const { id } = useParams<{ id: string }>();
    const matchId = parseInt(id || '0');
    const { data: match, isLoading } = useMatch(matchId);
    const [activeSetTab, setActiveSetTab] = useState<number>(0);
    const [editingSetId, setEditingSetId] = useState<number | null>(null);
    const [selectedPlayerId, setSelectedPlayerId] = useState<number | null>(null);
    const [viewMode, setViewMode] = useState<'team' | 'opponents'>('team');
    const createSetMutation = useCreateSet();
    const deleteSetMutation = useDeleteSet();
    const deleteMatchMutation = useDeleteMatch();
    const navigate = useNavigate();

    // Set default selected player when match loads
    useEffect(() => {
        if (match && match.match_players && match.match_players.length > 0 && !selectedPlayerId) {
            // Default to the first player on side A (User's side)
            const firstPlayer = match.match_players.find(p => p.side === 'A') || match.match_players[0];
            setSelectedPlayerId(firstPlayer.match_player_id);
        }
    }, [match, selectedPlayerId]);

    if (isLoading) return <div className="p-8">{tr('Loading match details...')}</div>;
    if (!match) return <div className="p-8">{tr('Match not found')}</div>;

    const canEdit = canEditMatch(match);
    const sets = match.sets || [];
    const currentSet = sets[activeSetTab];

    // Filter stats for the selected player
    const techStats = currentSet?.set_player_tech_stats?.find(s => s.match_player_id === selectedPlayerId);
    const tacticalStats = currentSet?.set_player_tactical_stats?.find(s => s.match_player_id === selectedPlayerId);
    const pmStats = currentSet?.set_player_physical_mental_stats?.find(s => s.match_player_id === selectedPlayerId);

    const isDoubles = match.format === 'doubles';
    const teamPlayers = match.match_players?.filter(p => p.side === 'A') || [];
    const opponents = match.match_players?.filter(p => p.side === 'B' || !p.is_tracked) || [];
    const opponentNames = opponents.map(opp => opp.players?.full_name || opp.display_name).join(' + ');

    // Get available players based on current view mode
    const availablePlayers = viewMode === 'team' ? teamPlayers : opponents;

    // Get the currently selected player info
    const selectedPlayer = match.match_players?.find(p => p.match_player_id === selectedPlayerId);

    const handleAddSet = async () => {
        try {
            await createSetMutation.mutateAsync({
                matchId: match.match_id,
                setNumber: sets.length + 1,
            });
        } catch (error) {
            console.error('Failed to add set:', error);
        }
    };

    const handleDeleteSet = async (setId: number) => {
        if (!confirm(tr('Are you sure you want to delete this set? This action cannot be undone.'))) {
            return;
        }
        try {
            await deleteSetMutation.mutateAsync(setId);
            if (activeSetTab >= sets.length - 1) {
                setActiveSetTab(Math.max(0, sets.length - 2));
            }
        } catch (error) {
            console.error('Failed to delete set:', error);
        }
    };

    const handleDeleteMatch = () => {
        if (!confirm(tr('Delete this match with all its sets and stats? Elo ratings are recalculated. You can restore it on the Team Admin page for 90 days.'))) return;
        deleteMatchMutation.mutate(match.match_id, {
            onSuccess: () => navigate('/dashboard/matches', { replace: true }),
        });
    };

    return (
        <div className="space-y-8 pb-12">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center space-x-4">
                    <Link to="/dashboard/matches">
                        <Button variant="ghost" size="icon">
                            <ArrowLeft className="h-4 w-4" />
                        </Button>
                    </Link>
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">{tr('Match Details')}</h2>
                </div>
                <div className="flex flex-wrap gap-2">
                    {canEdit && <Link to={`/dashboard/matches/${matchId}/edit`}>
                        <Button variant="outline" className="gap-2">
                            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                            </svg>
                            {tr('Edit Match')}
                        </Button>
                    </Link>}
                    <Link to={`/dashboard/matches/${matchId}/compare`}>
                        <Button variant="outline" className="gap-2">
                            <BarChart3 className="h-4 w-4" />
                            {tr('Compare Performance')}
                        </Button>
                    </Link>
                    {/* A tournament match belongs to its draw, so it is managed on the tournament page */}
                    {isAdmin && match.tournament_id == null && (
                        <Button
                            variant="outline"
                            className="gap-2 text-red-600 hover:text-red-700 hover:bg-red-50"
                            onClick={handleDeleteMatch}
                            disabled={deleteMatchMutation.isPending}
                        >
                            <Trash2 className="h-4 w-4" />
                            {deleteMatchMutation.isPending ? tr('Deleting...') : tr('Delete Match')}
                        </Button>
                    )}
                </div>
            </div>

            {deleteMatchMutation.isError && (
                <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
                    {tr('Could not delete the match. Please try again.')}
                </p>
            )}

            {/* Header Info */}
            <div className="bg-white rounded-xl border shadow-sm p-6">
                <div className="grid md:grid-cols-3 gap-6 items-center">
                    <div className="text-center md:text-left">
                        <div className="flex items-center justify-center md:justify-start gap-2 mb-1">
                            <p className="text-sm text-muted-foreground">{tr('Your Team')}</p>
                            {isDoubles && <span className="text-xs bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full">{tr('Doubles')}</span>}
                        </div>
                        <div className="space-y-1">
                            {teamPlayers.length > 0 ? (
                                teamPlayers.map(p => (
                                    <h3 key={p.match_player_id} className="text-xl font-bold text-indigo-600">
                                        {p.players?.full_name || p.display_name}
                                    </h3>
                                ))
                            ) : (
                                <h3 className="text-2xl font-bold text-indigo-600">{tr('Unknown')}</h3>
                            )}
                        </div>
                    </div>
                    <div className="text-center flex flex-col items-center">
                        <div className="text-4xl font-black tracking-tight my-2">
                            {match.score_line}
                        </div>
                        <span className={`inline-flex items-center rounded-full px-3 py-1 text-sm font-medium ${match.final_result === 'win' ? 'bg-green-100 text-green-800' : match.final_result === 'loss' ? 'bg-red-100 text-red-800' : 'bg-gray-100 text-gray-800'
                            }`}>
                            {tr(match.final_result ?? '').toUpperCase() || tr('NO RESULT YET')}
                        </span>
                    </div>
                    <div className="text-center md:text-right">
                        <p className="text-sm text-muted-foreground mb-1">{tr('Opponent{x}', { x: isDoubles ? 's' : '' })}</p>
                        <h3 className="text-2xl font-bold text-gray-700">{opponentNames || tr('Unknown')}</h3>
                    </div>
                </div>

                <div className="mt-6 pt-6 border-t grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                    <div className="flex items-center space-x-2 text-muted-foreground">
                        <Calendar className="h-4 w-4" />
                        <span>{match.match_date ? parseLocalDate(match.match_date).toLocaleDateString(dateLocale) : '-'}</span>
                    </div>
                    <div className="flex items-center space-x-2 text-muted-foreground">
                        <MapPin className="h-4 w-4" />
                        <span>{match.location || tr('Unknown Location')}</span>
                    </div>
                    <div className="flex items-center space-x-2 text-muted-foreground">
                        <Trophy className="h-4 w-4" />
                        <span className="capitalize">{tr(match.format || '-')}</span>
                    </div>
                    <div className="flex items-center space-x-2 text-muted-foreground">
                        <span className="font-semibold">{tr('Surface:')}</span>
                        <span className="capitalize">{tr(match.surface || '-')}</span>
                    </div>
                </div>

                {match.notes && !match.notes.startsWith('Partner:') && (
                    <div className="mt-4 pt-4 border-t text-sm text-muted-foreground">
                        <span className="font-semibold text-gray-700">{tr('Notes:')}</span> {match.notes.replace(/Partner: .*\n?/, '')}
                    </div>
                )}
            </div>

            <ResultConfirmation matchId={match.match_id} canEdit={canEdit} />

            {/* View Mode Toggle and Player Selection */}
            <div className="bg-white rounded-xl border shadow-sm p-4 space-y-4">
                {/* Toggle between Team and Opponents */}
                <div className="flex space-x-2 justify-center">
                    <button
                        onClick={() => {
                            setViewMode('team');
                            if (teamPlayers.length > 0) {
                                setSelectedPlayerId(teamPlayers[0].match_player_id);
                            }
                        }}
                        className={`flex items-center gap-2 px-6 py-2.5 rounded-lg text-sm font-semibold transition-all ${viewMode === 'team'
                            ? 'bg-indigo-600 text-white shadow-md'
                            : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                            }`}
                    >
                        <Users className="w-4 h-4" />
                        {tr('Your Team')}
                    </button>
                    <button
                        onClick={() => {
                            setViewMode('opponents');
                            if (opponents.length > 0) {
                                setSelectedPlayerId(opponents[0].match_player_id);
                            }
                        }}
                        className={`flex items-center gap-2 px-6 py-2.5 rounded-lg text-sm font-semibold transition-all ${viewMode === 'opponents'
                            ? 'bg-orange-600 text-white shadow-md'
                            : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                            }`}
                    >
                        <Users className="w-4 h-4" />
                        {tr('Opponents')}
                    </button>
                </div>

                {/* Player Selection Tabs */}
                {availablePlayers.length > 1 && (
                    <div className="flex space-x-2 justify-center flex-wrap gap-2">
                        {availablePlayers.map(p => (
                            <button
                                key={p.match_player_id}
                                onClick={() => setSelectedPlayerId(p.match_player_id)}
                                className={`flex items-center px-4 py-2 rounded-lg text-sm font-medium transition-all ${selectedPlayerId === p.match_player_id
                                    ? viewMode === 'team'
                                        ? 'bg-indigo-100 border-2 border-indigo-600 text-indigo-700'
                                        : 'bg-orange-100 border-2 border-orange-600 text-orange-700'
                                    : 'bg-gray-50 border-2 border-gray-200 text-gray-600 hover:bg-gray-100'
                                    }`}
                            >
                                {p.players?.full_name || p.display_name}
                            </button>
                        ))}
                    </div>
                )}

                {/* Current selection indicator */}
                {selectedPlayer && (
                    <div className="text-center">
                        <p className="text-sm text-muted-foreground">
                            {tr('Viewing stats for')}{' '}
                            <span className={`font-semibold ${viewMode === 'team' ? 'text-indigo-600' : 'text-orange-600'}`}>
                                {selectedPlayer.players?.full_name || selectedPlayer.display_name}
                            </span>
                            {' '}({viewMode === 'team' ? tr('Your Team') : tr('Opponent')})
                        </p>
                    </div>
                )}
            </div>

            {/* Stats Section */}
            {sets.length > 0 && (
                <div className="space-y-6">
                    <div className="flex items-center justify-between">
                        <div className="flex space-x-2 overflow-x-auto pb-2 flex-1">
                            {sets.map((set, index) => (
                                <button
                                    key={set.set_id}
                                    onClick={() => setActiveSetTab(index)}
                                    className={`px-4 py-2 rounded-full text-sm font-medium transition-colors whitespace-nowrap ${activeSetTab === index
                                        ? 'bg-indigo-600 text-white'
                                        : 'bg-white border text-gray-600 hover:bg-gray-50'
                                        }`}
                                >
                                    {tr('Set {set_number} ({games_side_a}-{games_side_b})', { set_number: set.set_number, games_side_a: set.games_side_a, games_side_b: set.games_side_b })}
                                </button>
                            ))}
                        </div>
                        {canEdit && <Button
                            onClick={handleAddSet}
                            size="sm"
                            className="ml-4"
                            disabled={createSetMutation.isPending}
                        >
                            <Plus className="h-4 w-4 mr-1" />
                            {tr('Add Set')}
                        </Button>}
                    </div>

                    {/* Edit Mode */}
                    {canEdit && editingSetId === currentSet?.set_id && selectedPlayerId !== null ? (
                        <SetStatsEditor
                            set={currentSet}
                            matchPlayerId={selectedPlayerId}
                            playerInfo={selectedPlayer}
                            isOpponent={viewMode === 'opponents'}
                            onClose={() => setEditingSetId(null)}
                        />
                    ) : (
                        <>
                            {/* Action Buttons */}
                            {canEdit && <div className="flex justify-end space-x-2">
                                <Button
                                    onClick={() => setEditingSetId(currentSet?.set_id)}
                                    variant="outline"
                                    size="sm"
                                    className={viewMode === 'opponents' ? 'border-orange-300 hover:bg-orange-50' : ''}
                                >
                                    <Edit className="h-4 w-4 mr-1" />
                                    {tr('Edit Stats for {full_name}', { full_name: selectedPlayer?.players?.full_name || selectedPlayer?.display_name || tr('Player') })}
                                </Button>
                                <Button
                                    onClick={() => handleDeleteSet(currentSet?.set_id)}
                                    variant="outline"
                                    size="sm"
                                    className="text-red-600 hover:text-red-700 hover:bg-red-50"
                                    disabled={deleteSetMutation.isPending || sets.length === 1}
                                >
                                    <Trash2 className="h-4 w-4 mr-1" />
                                    {tr('Delete Set')}
                                </Button>
                            </div>}

                            <SetStatsSummary techStats={techStats} tacticalStats={tacticalStats} pmStats={pmStats} />
                        </>
                    )}
                </div>
            )}

            {sets.length === 0 && (
                <div className="text-center py-12 bg-white rounded-xl border">
                    <p className="text-muted-foreground mb-4">{tr('No sets recorded for this match yet.')}</p>
                    {canEdit && <Button onClick={handleAddSet} disabled={createSetMutation.isPending}>
                        <Plus className="h-4 w-4 mr-1" />
                        {tr('Add First Set')}
                    </Button>}
                </div>
            )}
        </div>
    );
}
