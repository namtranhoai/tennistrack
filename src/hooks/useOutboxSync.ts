import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { onSent, type OutboxEntry } from '../lib/outbox';
import type { LiveMatchWithStats } from '../types/live';

const ofSet = (row: { match_player_id: number }, entry: Extract<OutboxEntry, { kind: 'stats' }>) => row.match_player_id === entry.matchPlayerId;

/** The loaded live match with one saved change in it. */
function withChange(match: LiveMatchWithStats, entry: OutboxEntry): LiveMatchWithStats {
    switch (entry.kind) {
        case 'newMatch':
            return match;
        case 'match':
            return { ...match, ...entry.values } as LiveMatchWithStats;
        case 'newSet':
            return { ...match, sets: [...match.sets.filter(s => s.set_id !== entry.row.set_id), entry.row] };
        case 'set':
            return { ...match, sets: match.sets.map(s => (s.set_id === entry.setId ? { ...s, ...entry.values } : s)) };
        case 'stats':
            return {
                ...match,
                sets: match.sets.map(s => (s.set_id !== entry.setId ? s : {
                    ...s,
                    set_player_tech_stats: [...(s.set_player_tech_stats ?? []).filter(r => !ofSet(r, entry)), entry.rows.tech],
                    set_player_tactical_stats: [...(s.set_player_tactical_stats ?? []).filter(r => !ofSet(r, entry)), entry.rows.tactical],
                    set_player_physical_mental_stats: [...(s.set_player_physical_mental_stats ?? []).filter(r => !ofSet(r, entry)), entry.rows.physicalMental],
                })),
            };
    }
}

/** Puts changes the server has taken into the loaded data, then refreshes what depends on them. */
export function useOutboxSync() {
    const queryClient = useQueryClient();
    useEffect(() => onSent(entry => {
        if (entry.kind !== 'newMatch') {
            queryClient.setQueriesData<LiveMatchWithStats>({ queryKey: ['liveMatch', entry.matchId] }, match => match && withChange(match, entry));
        }
        // Stats are sent every few seconds while tapping: no need to load the live match again each time
        const stale = entry.kind === 'stats' ? ['matches'] : ['matches', 'liveMatch', 'liveMatches'];
        if (entry.kind === 'match' || entry.kind === 'newMatch') stale.push('ratings', 'dashboardStats');
        stale.forEach(key => void queryClient.invalidateQueries({ queryKey: [key] }));
    }), [queryClient]);
}
