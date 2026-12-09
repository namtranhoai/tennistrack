import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTeamId } from './useTeamId';
import {
    fetchEloRules,
    fetchRatingHistory,
    recomputeTeamRatings,
    saveEloRules,
} from '../services/ratingService';
import { computeStandings, EloRules, PlayerStanding, RatingEvent } from '../lib/elo';

export function useEloRules() {
    const teamId = useTeamId();
    return useQuery<EloRules>({
        queryKey: ['eloRules', teamId],
        queryFn: () => fetchEloRules(teamId!),
        enabled: !!teamId,
    });
}

export function useRatingHistory() {
    const teamId = useTeamId();
    return useQuery<RatingEvent[]>({
        queryKey: ['ratings', teamId],
        queryFn: () => fetchRatingHistory(teamId!),
        enabled: !!teamId,
        retry: false,
    });
}

/** Current Elo standings (rating, rank, tier, ±7 days) keyed by player_id. */
export function useTeamStandings() {
    const rules = useEloRules();
    const history = useRatingHistory();

    const standings = useMemo<Map<number, PlayerStanding>>(() => {
        if (!rules.data || !history.data) return new Map();
        return computeStandings(history.data, rules.data);
    }, [rules.data, history.data]);

    return {
        standings,
        rules: rules.data,
        history: history.data,
        isLoading: rules.isLoading || history.isLoading,
        error: history.error || rules.error,
    };
}

export function useRecomputeRatings() {
    const teamId = useTeamId();
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: () => recomputeTeamRatings(teamId!),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['ratings'] });
        },
    });
}

export function useSaveEloRules() {
    const teamId = useTeamId();
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async (rules: EloRules) => {
            await saveEloRules(teamId!, rules);
            // New rules apply to the whole history
            await recomputeTeamRatings(teamId!);
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['eloRules'] });
            queryClient.invalidateQueries({ queryKey: ['ratings'] });
        },
    });
}
