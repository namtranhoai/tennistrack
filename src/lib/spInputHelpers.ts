import { tr } from './i18n';
import { QuickKPIs, EventCounters, DetailedStats, SetStatus, MatchPlayer } from '../types/live';
import { db } from './db';
import type { Tables } from '../types/db';

type SetRow = Tables<'sets'>;

/**
 * Derive initial detailed stats estimates from Quick KPIs
 */
export function deriveStatsFromKPIs(kpis: QuickKPIs): Partial<DetailedStats> {
    const derived: Partial<DetailedStats> = {};

    // Serve quality mapping (rough estimates)
    if (kpis.serveQuality) {
        // These are just placeholders - actual values come from events
        derived.first_serve_in = 0;
        derived.first_serve_total = 0;
    }

    // Return quality mapping
    if (kpis.returnQuality) {
        derived.returns_in = 0;
        derived.returns_total = 0;
        derived.deep_returns = 0;
    }

    // Error level mapping
    if (kpis.unforcedErrorsLevel) {
        // Low/Medium/High - will be reflected in event counters
        derived.fh_unforced_errors = 0;
        derived.bh_unforced_errors = 0;
    }

    // Winner level mapping
    if (kpis.winnersLevel) {
        derived.fh_winners = 0;
        derived.bh_winners = 0;
    }

    // Focus level mapping (1-10 scale)
    if (kpis.focusLevel) {
        const focusMap = { low: 4, medium: 7, high: 9 };
        derived.focus_rating = focusMap[kpis.focusLevel];
    }

    // Energy level mapping (1-10 scale)
    if (kpis.energyLevel) {
        const energyMap = { low: 4, medium: 7, high: 9 };
        derived.speed_rating = energyMap[kpis.energyLevel];
        derived.recovery_rating = energyMap[kpis.energyLevel];
    }

    return derived;
}

/**
 * Merge event counters into detailed stats
 */
export function mergeEventCounters(
    events: EventCounters,
    existingStats: Partial<DetailedStats>
): Partial<DetailedStats> {
    return {
        ...existingStats,
        fh_winners: events.fhWinners,
        bh_winners: events.bhWinners,
        fh_unforced_errors: events.fhUnforcedErrors,
        bh_unforced_errors: events.bhUnforcedErrors,
        aces: events.aces,
        double_faults: events.doubleFaults,
        long_rallies_won: events.longRalliesWon,
        long_rallies_lost: events.longRalliesLost,
        volley_winners: events.volleyWinners,
        volley_errors: events.volleyErrors,
    };
}

/**
 * Compute set status from timestamps
 */
export function computeSetStatus(set: SetRow): SetStatus {
    if (set.completed_at) {
        return 'finished';
    }
    if (set.started_at) {
        return 'in_progress';
    }
    return 'planned';
}

/**
 * Format match name from match players
 */
export function formatMatchName(matchPlayers: MatchPlayer[]): string {
    const sideA = matchPlayers.filter(p => p.side === 'A');
    const sideB = matchPlayers.filter(p => p.side === 'B');

    const formatSide = (players: MatchPlayer[]) => {
        return players.map(p => p.display_name).join(' / ');
    };

    const nameA = formatSide(sideA);
    const nameB = formatSide(sideB);

    return tr('{nameA} vs {nameB}', { nameA, nameB });
}

/**
 * Initialize empty Quick KPIs
 */
export function initQuickKPIs(): QuickKPIs {
    return {
        serveQuality: null,
        returnQuality: null,
        unforcedErrorsLevel: null,
        winnersLevel: null,
        focusLevel: null,
        energyLevel: null,
    };
}

/**
 * Initialize empty event counters
 */
export function initEventCounters(): EventCounters {
    return {
        fhWinners: 0,
        bhWinners: 0,
        fhUnforcedErrors: 0,
        bhUnforcedErrors: 0,
        aces: 0,
        doubleFaults: 0,
        netErrors: 0,
        longRalliesWon: 0,
        longRalliesLost: 0,
        volleyWinners: 0,
        volleyErrors: 0,
    };
}

/**
 * Initialize empty detailed stats
 */
export function initDetailedStats(): DetailedStats {
    return {
        // Serve
        first_serve_in: 0,
        first_serve_total: 0,
        first_serve_points_won: 0,
        second_serve_in: 0,
        second_serve_total: 0,
        second_serve_points_won: 0,
        aces: 0,
        double_faults: 0,
        serve_plus1_points_won: 0,

        // Return
        returns_in: 0,
        returns_total: 0,
        deep_returns: 0,
        return_winners: 0,
        return_unforced_errors: 0,
        breaks_won: 0,
        break_points_won: 0,
        break_points_total: 0,

        // Rally
        avg_rally_length: 0,
        long_rallies_won: 0,
        long_rallies_lost: 0,
        attacking_points_played: 0,
        attacking_points_won: 0,
        defensive_points_played: 0,
        defensive_points_won: 0,

        // Groundstrokes
        fh_winners: 0,
        fh_unforced_errors: 0,
        fh_forced_errors_drawn: 0,
        bh_winners: 0,
        bh_unforced_errors: 0,
        bh_forced_errors_drawn: 0,

        // Net
        net_approaches: 0,
        net_points_won: 0,
        volley_winners: 0,
        volley_errors: 0,
        smash_winners: 0,
        smash_errors: 0,

        // Tactical
        game_deuce_played: 0,
        game_deuce_won: 0,
        bp_saved: 0,
        bp_faced: 0,
        game_from_40_0_lost: 0,
        deep_shots: 0,
        mid_court_shots: 0,
        short_balls_given: 0,
        shots_to_opponent_bh: 0,
        shots_to_opponent_fh: 0,

        // Physical/Mental
        speed_rating: 5,
        recovery_rating: 5,
        fatigue_errors: 0,
        confidence_rating: 5,
        emotion_control: 5,
        focus_rating: 5,
        tactical_adjustment: 5,
        coach_notes: '',
    };
}

// ---------------------------------------------------------------------
// Saving: split DetailedStats into the three per-set stats tables
// ---------------------------------------------------------------------
const TECH_STATS_FIELDS = [
    'first_serve_in',
    'first_serve_total',
    'first_serve_points_won',
    'second_serve_in',
    'second_serve_total',
    'second_serve_points_won',
    'aces',
    'double_faults',
    'serve_plus1_points_won',
    'returns_in',
    'returns_total',
    'deep_returns',
    'return_winners',
    'return_unforced_errors',
    'breaks_won',
    'break_points_won',
    'break_points_total',
    'avg_rally_length',
    'long_rallies_won',
    'long_rallies_lost',
    'attacking_points_played',
    'attacking_points_won',
    'defensive_points_played',
    'defensive_points_won',
    'fh_winners',
    'fh_unforced_errors',
    'fh_forced_errors_drawn',
    'bh_winners',
    'bh_unforced_errors',
    'bh_forced_errors_drawn',
    'net_approaches',
    'net_points_won',
    'volley_winners',
    'volley_errors',
    'smash_winners',
    'smash_errors',
] as const;

const TACTICAL_STATS_FIELDS = [
    'game_deuce_played',
    'game_deuce_won',
    'bp_saved',
    'bp_faced',
    'game_from_40_0_lost',
    'deep_shots',
    'mid_court_shots',
    'short_balls_given',
    'shots_to_opponent_bh',
    'shots_to_opponent_fh',
] as const;

const PHYSICAL_MENTAL_STATS_FIELDS = [
    'speed_rating',
    'recovery_rating',
    'fatigue_errors',
    'confidence_rating',
    'emotion_control',
    'focus_rating',
    'tactical_adjustment',
] as const;

function pick<K extends keyof DetailedStats>(stats: DetailedStats, keys: readonly K[]): Pick<DetailedStats, K> {
    const out = {} as Pick<DetailedStats, K>;
    for (const key of keys) out[key] = stats[key];
    return out;
}

/** The rows to upsert into the three stats tables for one player in one set. */
export function buildSetPlayerStatsRows(setId: number, matchPlayerId: number, stats: DetailedStats, coachNotes: string | null) {
    const ids = { set_id: setId, match_player_id: matchPlayerId };
    return {
        tech: { ...ids, ...pick(stats, TECH_STATS_FIELDS) },
        tactical: { ...ids, ...pick(stats, TACTICAL_STATS_FIELDS) },
        physicalMental: { ...ids, ...pick(stats, PHYSICAL_MENTAL_STATS_FIELDS), coach_notes: coachNotes },
    };
}

export type SetPlayerStatsRows = ReturnType<typeof buildSetPlayerStatsRows>;

/** Upserts the three stats rows built by buildSetPlayerStatsRows. */
export function upsertSetPlayerStats(rows: SetPlayerStatsRows) {
    const onConflict = 'set_id,match_player_id';
    return Promise.all([
        db.from('set_player_tech_stats').upsert(rows.tech, { onConflict }),
        db.from('set_player_tactical_stats').upsert(rows.tactical, { onConflict }),
        db.from('set_player_physical_mental_stats').upsert(rows.physicalMental, { onConflict }),
    ]);
}

const QUICK_KPI_PREFIX = 'QUICK_KPIs:';

/** Puts the Quick KPIs as JSON on the first line of the coach notes, replacing any older KPI line. */
export function embedQuickKPIsInNotes(kpis: QuickKPIs, notes: string | null | undefined): string {
    const notesWithoutKPIs = (notes || '').split('\n').filter(line => !line.startsWith(QUICK_KPI_PREFIX)).join('\n');
    return `${QUICK_KPI_PREFIX}${JSON.stringify(kpis)}\n${notesWithoutKPIs}`.trim();
}
