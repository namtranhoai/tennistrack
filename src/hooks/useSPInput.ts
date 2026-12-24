import { tr } from '../lib/i18n';
import { useCallback, useEffect, useState, useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { db } from '../lib/db';
import { EventCounters, DetailedStats, SPInputState } from '../types/live';
import {
    initQuickKPIs,
    initEventCounters,
    initDetailedStats,
    mergeEventCounters,
    buildSetPlayerStatsRows,
    upsertSetPlayerStats,
    embedQuickKPIsInNotes,
} from '../lib/spInputHelpers';
import type { Tables } from '../types/db';

type TechStatsRow = Tables<'set_player_tech_stats'>;
type TacticalStatsRow = Tables<'set_player_tactical_stats'>;
type PhysicalMentalStatsRow = Tables<'set_player_physical_mental_stats'>;

/**
 * Core hook for SP-Input state management
 * Handles loading, saving, and managing all three layers of input
 */
export function useSPInput(setId: number | null, matchPlayerId: number | null) {
    const queryClient = useQueryClient();

    const [state, setState] = useState<SPInputState>({
        quickKPIs: initQuickKPIs(),
        eventCounters: initEventCounters(),
        detailedStats: initDetailedStats(),
        isLoading: false,
        isSaving: false,
        lastSaved: null,
    });

    /**
     * Load existing stats from database
     */
    const loadStats = useCallback(async (setId: number, matchPlayerId: number) => {
        setState(prev => ({ ...prev, isLoading: true }));

        try {
            // Load all three stat tables
            const [techResult, tacticalResult, pmResult] = await Promise.all([
                db
                    .from('set_player_tech_stats')
                    .select('*')
                    .eq('set_id', setId)
                    .eq('match_player_id', matchPlayerId)
                    .maybeSingle(),
                db
                    .from('set_player_tactical_stats')
                    .select('*')
                    .eq('set_id', setId)
                    .eq('match_player_id', matchPlayerId)
                    .maybeSingle(),
                db
                    .from('set_player_physical_mental_stats')
                    .select('*')
                    .eq('set_id', setId)
                    .eq('match_player_id', matchPlayerId)
                    .maybeSingle(),
            ]);

            if (techResult.error) throw techResult.error;
            if (tacticalResult.error) throw tacticalResult.error;
            if (pmResult.error) throw pmResult.error;

            const techStats = techResult.data as TechStatsRow | null;
            const tacticalStats = tacticalResult.data as TacticalStatsRow | null;
            const pmStats = pmResult.data as PhysicalMentalStatsRow | null;

            // Merge loaded stats into detailedStats
            const loadedStats: DetailedStats = {
                // Tech stats
                first_serve_in: techStats?.first_serve_in ?? 0,
                first_serve_total: techStats?.first_serve_total ?? 0,
                first_serve_points_won: techStats?.first_serve_points_won ?? 0,
                second_serve_in: techStats?.second_serve_in ?? 0,
                second_serve_total: techStats?.second_serve_total ?? 0,
                second_serve_points_won: techStats?.second_serve_points_won ?? 0,
                aces: techStats?.aces ?? 0,
                double_faults: techStats?.double_faults ?? 0,
                serve_plus1_points_won: techStats?.serve_plus1_points_won ?? 0,
                returns_in: techStats?.returns_in ?? 0,
                returns_total: techStats?.returns_total ?? 0,
                deep_returns: techStats?.deep_returns ?? 0,
                return_winners: techStats?.return_winners ?? 0,
                return_unforced_errors: techStats?.return_unforced_errors ?? 0,
                breaks_won: techStats?.breaks_won ?? 0,
                break_points_won: techStats?.break_points_won ?? 0,
                break_points_total: techStats?.break_points_total ?? 0,
                avg_rally_length: techStats?.avg_rally_length ?? 0,
                long_rallies_won: techStats?.long_rallies_won ?? 0,
                long_rallies_lost: techStats?.long_rallies_lost ?? 0,
                attacking_points_played: techStats?.attacking_points_played ?? 0,
                attacking_points_won: techStats?.attacking_points_won ?? 0,
                defensive_points_played: techStats?.defensive_points_played ?? 0,
                defensive_points_won: techStats?.defensive_points_won ?? 0,
                fh_winners: techStats?.fh_winners ?? 0,
                fh_unforced_errors: techStats?.fh_unforced_errors ?? 0,
                fh_forced_errors_drawn: techStats?.fh_forced_errors_drawn ?? 0,
                bh_winners: techStats?.bh_winners ?? 0,
                bh_unforced_errors: techStats?.bh_unforced_errors ?? 0,
                bh_forced_errors_drawn: techStats?.bh_forced_errors_drawn ?? 0,
                net_approaches: techStats?.net_approaches ?? 0,
                net_points_won: techStats?.net_points_won ?? 0,
                volley_winners: techStats?.volley_winners ?? 0,
                volley_errors: techStats?.volley_errors ?? 0,
                smash_winners: techStats?.smash_winners ?? 0,
                smash_errors: techStats?.smash_errors ?? 0,

                // Tactical stats
                game_deuce_played: tacticalStats?.game_deuce_played ?? 0,
                game_deuce_won: tacticalStats?.game_deuce_won ?? 0,
                bp_saved: tacticalStats?.bp_saved ?? 0,
                bp_faced: tacticalStats?.bp_faced ?? 0,
                game_from_40_0_lost: tacticalStats?.game_from_40_0_lost ?? 0,
                deep_shots: tacticalStats?.deep_shots ?? 0,
                mid_court_shots: tacticalStats?.mid_court_shots ?? 0,
                short_balls_given: tacticalStats?.short_balls_given ?? 0,
                shots_to_opponent_bh: tacticalStats?.shots_to_opponent_bh ?? 0,
                shots_to_opponent_fh: tacticalStats?.shots_to_opponent_fh ?? 0,

                // Physical/Mental stats
                speed_rating: pmStats?.speed_rating ?? 5,
                recovery_rating: pmStats?.recovery_rating ?? 5,
                fatigue_errors: pmStats?.fatigue_errors ?? 0,
                confidence_rating: pmStats?.confidence_rating ?? 5,
                emotion_control: pmStats?.emotion_control ?? 5,
                focus_rating: pmStats?.focus_rating ?? 5,
                tactical_adjustment: pmStats?.tactical_adjustment ?? 5,
                coach_notes: pmStats?.coach_notes ?? '',
            };

            // Initialize event counters from loaded stats
            const loadedEvents: EventCounters = {
                fhWinners: loadedStats.fh_winners,
                bhWinners: loadedStats.bh_winners,
                fhUnforcedErrors: loadedStats.fh_unforced_errors,
                bhUnforcedErrors: loadedStats.bh_unforced_errors,
                aces: loadedStats.aces,
                doubleFaults: loadedStats.double_faults,
                netErrors: 0, // Not stored separately
                longRalliesWon: loadedStats.long_rallies_won,
                longRalliesLost: loadedStats.long_rallies_lost,
                volleyWinners: loadedStats.volley_winners,
                volleyErrors: loadedStats.volley_errors,
            };

            // Try to parse Quick KPIs from coach_notes if they exist
            let loadedKPIs = initQuickKPIs();
            if (pmStats?.coach_notes) {
                try {
                    const notesLines = pmStats.coach_notes.split('\n');
                    const kpiLine = notesLines.find(line => line.startsWith('QUICK_KPIs:'));
                    if (kpiLine) {
                        const kpiJson = kpiLine.replace('QUICK_KPIs:', '').trim();
                        loadedKPIs = JSON.parse(kpiJson);
                    }
                } catch {
                    // notes without valid Quick KPIs are ignored
                }
            }

            setState({
                quickKPIs: loadedKPIs, // Load KPIs from coach_notes
                eventCounters: loadedEvents,
                detailedStats: loadedStats,
                isLoading: false,
                isSaving: false,
                lastSaved: null,
            });
        } catch (error) {
            console.error('Error loading stats:', error);
            setState(prev => ({ ...prev, isLoading: false }));
        }
    }, []); // Empty dependency array since it doesn't depend on any external values

    // Load stats when setId or matchPlayerId changes
    useEffect(() => {
        if (setId && matchPlayerId) {
            loadStats(setId, matchPlayerId);
        } else {
            // Reset to empty state
            setState({
                quickKPIs: initQuickKPIs(),
                eventCounters: initEventCounters(),
                detailedStats: initDetailedStats(),
                isLoading: false,
                isSaving: false,
                lastSaved: null,
            });
        }
    }, [setId, matchPlayerId, loadStats]);

    // Auto-save when player changes (to preserve data before switching)
    const prevPlayerRef = useRef<{ setId: number | null; matchPlayerId: number | null }>({
        setId: null,
        matchPlayerId: null,
    });

    useEffect(() => {
        const prevSetId = prevPlayerRef.current.setId;
        const prevMatchPlayerId = prevPlayerRef.current.matchPlayerId;

        // If player changed (and we had a previous player), save the old player's data
        if (prevSetId && prevMatchPlayerId && (prevSetId !== setId || prevMatchPlayerId !== matchPlayerId)) {
            // Check if there's any data to save
            const hasEventData =
                state.eventCounters.fhWinners > 0 ||
                state.eventCounters.bhWinners > 0 ||
                state.eventCounters.aces > 0 ||
                state.eventCounters.doubleFaults > 0 ||
                state.eventCounters.fhUnforcedErrors > 0 ||
                state.eventCounters.bhUnforcedErrors > 0 ||
                state.eventCounters.longRalliesWon > 0 ||
                state.eventCounters.longRalliesLost > 0 ||
                state.eventCounters.volleyWinners > 0 ||
                state.eventCounters.volleyErrors > 0;

            const hasDetailedData =
                state.detailedStats.first_serve_total > 0 ||
                state.detailedStats.returns_total > 0;

            const hasData = hasEventData || hasDetailedData;

            if (hasData && !state.isSaving) {

                const statsToSave = mergeEventCounters(state.eventCounters, state.detailedStats) as DetailedStats;
                // Keep the Quick KPIs line, as "Save All Stats" does, so switching players never drops it
                const coachNotes = embedQuickKPIsInNotes(state.quickKPIs, statsToSave.coach_notes);
                const rows = buildSetPlayerStatsRows(prevSetId, prevMatchPlayerId, statsToSave, coachNotes);

                // Save silently in the background
                upsertSetPlayerStats(rows).catch(error => {
                    console.error('Auto-save error:', error);
                });
            }
        }

        // Update ref to current player
        prevPlayerRef.current = { setId, matchPlayerId };
    }, [setId, matchPlayerId, state]);


    /**
     * Increment an event counter
     */
    const incrementEvent = useCallback((eventKey: keyof EventCounters) => {
        setState(prev => ({
            ...prev,
            eventCounters: {
                ...prev.eventCounters,
                [eventKey]: prev.eventCounters[eventKey] + 1,
            },
        }));
    }, []);

    /**
     * Decrement an event counter (minimum 0)
     */
    const decrementEvent = useCallback((eventKey: keyof EventCounters) => {
        setState(prev => ({
            ...prev,
            eventCounters: {
                ...prev.eventCounters,
                [eventKey]: Math.max(0, prev.eventCounters[eventKey] - 1),
            },
        }));
    }, []);

    /**
     * Update detailed stats
     */
    const updateDetailedStats = useCallback((stats: Partial<DetailedStats>) => {
        setState(prev => ({
            ...prev,
            detailedStats: { ...prev.detailedStats, ...stats },
        }));
    }, []);

    /**
     * Derive detailed stats from Event Counters
     */
    const deriveDetailedStats = useCallback(() => {
        setState(prev => {
            const mergedWithEvents = mergeEventCounters(prev.eventCounters, prev.detailedStats);

            return {
                ...prev,
                detailedStats: {
                    ...prev.detailedStats,
                    ...mergedWithEvents,
                },
            };
        });
    }, []);


    /**
     * Save detailed stats to database
     */
    const saveDetailedStatsMutation = useMutation({
        mutationFn: async () => {
            if (!setId || !matchPlayerId) throw new Error(tr('Set and player must be selected'));

            // Merge event counters into stats before saving
            const statsToSave = mergeEventCounters(state.eventCounters, state.detailedStats) as DetailedStats;

            setState(prev => ({ ...prev, isSaving: true }));

            const coachNotes = embedQuickKPIsInNotes(state.quickKPIs, statsToSave.coach_notes);
            const rows = buildSetPlayerStatsRows(setId, matchPlayerId, statsToSave, coachNotes);
            const [techResult, tacticalResult, pmResult] = await upsertSetPlayerStats(rows);

            if (techResult.error) throw techResult.error;
            if (tacticalResult.error) throw tacticalResult.error;
            if (pmResult.error) throw pmResult.error;

            return { success: true };
        },
        onSuccess: () => {
            setState(prev => ({ ...prev, isSaving: false, lastSaved: new Date() }));
            queryClient.invalidateQueries({ queryKey: ['matches'] });
            queryClient.invalidateQueries({ queryKey: ['liveMatch'] });
        },
        onError: (error) => {
            console.error('Error saving stats:', error);
            setState(prev => ({ ...prev, isSaving: false }));
        },
    });

    return {
        state,
        incrementEvent,
        decrementEvent,
        updateDetailedStats,
        deriveDetailedStats,
        saveDetailedStats: saveDetailedStatsMutation.mutate,
        isLoadingStats: state.isLoading,
        isSavingStats: state.isSaving || saveDetailedStatsMutation.isPending,
    };
}
