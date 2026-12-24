import { tr } from '../lib/i18n';
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { db } from '../lib/db';
import { useOutbox, type OutboxEntry } from '../lib/outbox';
import type { LiveMatchDetails, LiveMatchWithStats } from '../types/live';
import { useTeamId } from './useTeamId';
import { computeSetStatus } from '../lib/spInputHelpers';

/** The saved match with the changes on top that are still waiting on this device. */
function withWaiting(match: LiveMatchWithStats, entries: OutboxEntry[]): LiveMatchDetails {
    let sets = match.sets;
    let values = {};
    for (const e of entries) {
        if (e.kind === 'newMatch' || e.matchId !== match.match_id) continue;
        if (e.kind === 'newSet') sets = [...sets, e.row];
        else if (e.kind === 'set') sets = sets.map(s => (s.set_id === e.setId ? { ...s, ...e.values } : s));
        else if (e.kind === 'match') values = e.values;
    }
    return {
        ...match,
        ...values,
        sets: sets.map(s => ({ ...s, status: computeSetStatus(s) })).sort((a, b) => a.set_number - b.set_number),
    };
}

/**
 * Hook to fetch a single match with all details for live tracking
 */
export function useLiveMatch(matchId: number) {
    const teamId = useTeamId();
    const { entries } = useOutbox();

    const query = useQuery<LiveMatchWithStats>({
        queryKey: ['liveMatch', matchId, teamId],
        queryFn: async () => {
            if (!teamId) throw new Error(tr('No team membership found'));

            const { data, error } = await db
                .from('matches')
                .select(`
          *,
          match_players (
            *,
            players:player_id (
              full_name,
              avatar_url
            )
          ),
          sets (
            *,
            set_player_tech_stats (*),
            set_player_tactical_stats (*),
            set_player_physical_mental_stats (*)
          )
        `)
                .eq('match_id', matchId)
                .eq('team_id', teamId)
                .single();

            if (error) throw error;
            return { ...data, sets: data.sets ?? [] } as LiveMatchWithStats;
        },
        enabled: !!matchId && !!teamId,
    });

    const data = useMemo(() => query.data && withWaiting(query.data, entries), [query.data, entries]);
    return { data, isLoading: query.isLoading, error: query.error };
}
