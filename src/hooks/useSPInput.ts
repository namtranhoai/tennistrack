import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { db } from '../lib/db';
import { isReachable } from '../lib/connection';
import { enqueue, flush, outboxEntries, resolveSetId, useOutbox } from '../lib/outbox';
import { EventCounters, DetailedStats, LiveMatchWithStats, SPInputState } from '../types/live';
import {
    initQuickKPIs,
    initEventCounters,
    initDetailedStats,
    mergeEventCounters,
    buildSetPlayerStatsRows,
    embedQuickKPIsInNotes,
} from '../lib/spInputHelpers';
import type { Tables } from '../types/db';

interface StatsRows {
    tech: Partial<Tables<'set_player_tech_stats'>> | null;
    tactical: Partial<Tables<'set_player_tactical_stats'>> | null;
    physicalMental: Partial<Tables<'set_player_physical_mental_stats'>> | null;
}

/** Taps are on this device at once; the server gets them in batches this often */
const SEND_EVERY_MS = 5_000;
/** On a slow connection, go on with the stats that came with the match after this long */
const LOAD_PATIENCE_MS = 5_000;

const emptyState = (): SPInputState => ({
    quickKPIs: initQuickKPIs(),
    eventCounters: initEventCounters(),
    detailedStats: initDetailedStats(),
});

function stateFromRows({ tech: techStats, tactical: tacticalStats, physicalMental: pmStats }: StatsRows): SPInputState {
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

    return { quickKPIs: loadedKPIs, eventCounters: loadedEvents, detailedStats: loadedStats };
}

async function fetchRows(setId: number, matchPlayerId: number): Promise<StatsRows> {
    const [tech, tactical, physicalMental] = await Promise.all(
        ['set_player_tech_stats', 'set_player_tactical_stats', 'set_player_physical_mental_stats'].map(async table => {
            const { data, error } = await db.from(table).select('*').eq('set_id', setId).eq('match_player_id', matchPlayerId).maybeSingle();
            if (error) throw error;
            return data;
        })
    );
    return { tech, tactical, physicalMental };
}

/**
 * One player's stats in one set. Every change is saved on this device at once and
 * sent to the server by the outbox (src/lib/outbox.ts), also when there is no
 * connection right now.
 */
export function useSPInput(matchId: number, setId: number, matchPlayerId: number, label: string) {
    const queryClient = useQueryClient();
    const { entries, sending } = useOutbox();
    const [state, setState] = useState<SPInputState | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const stateRef = useRef<SPInputState | null>(null);

    const show = useCallback((next: SPInputState | null) => {
        stateRef.current = next;
        setState(next);
    }, []);

    /** The stats that came with the match, or undefined when the set is not loaded */
    const rowsInMatch = useCallback((id: number): StatsRows | undefined => {
        const set = queryClient.getQueriesData<LiveMatchWithStats>({ queryKey: ['liveMatch', matchId] })
            .flatMap(([, match]) => match?.sets ?? [])
            .find(s => s.set_id === id);
        if (!set) return undefined;
        const mine = <T extends { match_player_id: number }>(rows?: T[]) => rows?.find(r => r.match_player_id === matchPlayerId) ?? null;
        return {
            tech: mine(set.set_player_tech_stats),
            tactical: mine(set.set_player_tactical_stats),
            physicalMental: mine(set.set_player_physical_mental_stats),
        };
    }, [queryClient, matchId, matchPlayerId]);

    // Load stats when the set or player changes. Newest first: what waits on this
    // device, then the server, then the copy that came with the match.
    useEffect(() => {
        let cancelled = false;
        const load = async (): Promise<SPInputState> => {
            const id = resolveSetId(setId);
            const waiting = outboxEntries().find(e => e.kind === 'stats' && e.setId === id && e.matchPlayerId === matchPlayerId);
            if (waiting?.kind === 'stats') return stateFromRows(waiting.rows);
            if (id < 0) return emptyState(); // created offline, nothing entered yet
            const copy = rowsInMatch(id);
            if (copy && !isReachable()) return stateFromRows(copy);
            try {
                const fromServer = fetchRows(id, matchPlayerId);
                if (!copy) return stateFromRows(await fromServer);
                const patience = new Promise<StatsRows>(resolve => setTimeout(() => resolve(copy), LOAD_PATIENCE_MS));
                return stateFromRows(await Promise.race([fromServer, patience]));
            } catch (error) {
                if (copy) return stateFromRows(copy);
                throw error;
            }
        };
        show(null);
        setLoadError(null);
        load().then(
            next => { if (!cancelled) show(next); },
            error => {
                console.error('Error loading stats:', error);
                if (!cancelled) setLoadError((error as Error).message);
            }
        );
        return () => {
            cancelled = true;
            void flush(); // done with this player: send now
        };
    }, [setId, matchPlayerId, rowsInMatch, show]);

    const save = useCallback(() => {
        const current = stateRef.current;
        if (!current) return;
        const id = resolveSetId(setId);
        const stats = mergeEventCounters(current.eventCounters, current.detailedStats) as DetailedStats;
        // The Quick KPIs line is kept in the notes
        const rows = buildSetPlayerStatsRows(id, matchPlayerId, stats, embedQuickKPIsInNotes(current.quickKPIs, stats.coach_notes));
        enqueue({ kind: 'stats', matchId, setId: id, matchPlayerId, rows }, label, SEND_EVERY_MS);
    }, [matchId, setId, matchPlayerId, label]);

    const change = useCallback((update: (current: SPInputState) => Partial<SPInputState>) => {
        const current = stateRef.current;
        if (!current) return;
        show({ ...current, ...update(current) });
        save();
    }, [save, show]);

    /**
     * Increment an event counter
     */
    const incrementEvent = useCallback((eventKey: keyof EventCounters) => {
        change(({ eventCounters }) => ({ eventCounters: { ...eventCounters, [eventKey]: eventCounters[eventKey] + 1 } }));
    }, [change]);

    /**
     * Decrement an event counter (minimum 0)
     */
    const decrementEvent = useCallback((eventKey: keyof EventCounters) => {
        change(({ eventCounters }) => ({ eventCounters: { ...eventCounters, [eventKey]: Math.max(0, eventCounters[eventKey] - 1) } }));
    }, [change]);

    /**
     * Update detailed stats
     */
    const updateDetailedStats = useCallback((stats: Partial<DetailedStats>) => {
        change(({ detailedStats }) => ({ detailedStats: { ...detailedStats, ...stats } }));
    }, [change]);

    /**
     * Derive detailed stats from Event Counters
     */
    const deriveDetailedStats = useCallback(() => {
        change(({ eventCounters, detailedStats }) => ({
            detailedStats: { ...detailedStats, ...mergeEventCounters(eventCounters, detailedStats) },
        }));
    }, [change]);

    /** Send everything now instead of within a few seconds */
    const saveDetailedStats = useCallback(() => {
        save();
        void flush();
    }, [save]);

    const id = resolveSetId(setId);
    const isWaiting = entries.some(e => e.kind === 'stats' && e.setId === id && e.matchPlayerId === matchPlayerId);

    return {
        /** null while loading */
        state,
        loadError,
        incrementEvent,
        decrementEvent,
        updateDetailedStats,
        deriveDetailedStats,
        saveDetailedStats,
        /** Not on the server yet, but safe on this device */
        isWaiting,
        isSavingStats: isWaiting && sending,
    };
}
