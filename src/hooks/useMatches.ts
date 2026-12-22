import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, db } from '../lib/db';
import { fetchCurrentTeamId, isUndecidedMatch, requireTeamId, unwrap } from '../lib/query';
import type { TablesInsert, TablesUpdate } from '../types/db';
import type { MatchWithPlayer, MatchDetails, MatchRow } from '../types/extended';
import { useTeamId } from './useTeamId';
import { recomputeTeamRatingsSafe } from '../services/ratingService';

type MatchInsert = TablesInsert<'matches'>;
type MatchUpdate = TablesUpdate<'matches'>;
type SetInsert = TablesInsert<'sets'>;
type SetTechStatsInsert = TablesInsert<'set_player_tech_stats'>;
type SetTacticalStatsInsert = TablesInsert<'set_player_tactical_stats'>;
type SetPhysicalMentalStatsInsert = TablesInsert<'set_player_physical_mental_stats'>;

export function useMatches() {
    const teamId = useTeamId();

    return useQuery<MatchWithPlayer[]>({
        queryKey: ['matches', teamId],
        queryFn: async () => {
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
          )
        `)
                .eq('team_id', requireTeamId(teamId))
                .order('match_date', { ascending: false });

            if (error) throw error;
            return (data as unknown as MatchWithPlayer[]).filter(m => !isUndecidedMatch(m));
        },
        enabled: !!teamId,
    });
}

export function useMatch(id: number) {
    const teamId = useTeamId();

    return useQuery<MatchDetails>({
        queryKey: ['matches', id, teamId],
        queryFn: async () => {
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
                .eq('match_id', id)
                .eq('team_id', requireTeamId(teamId))
                .single();

            if (error) throw error;
            const match = data as unknown as MatchDetails;
            match.sets?.sort((a, b) => a.set_number - b.set_number);
            return match;
        },
        enabled: !!id && !!teamId,
    });
}

export function usePlayerMatches(playerId: number) {
    const teamId = useTeamId();

    return useQuery<MatchWithPlayer[]>({
        queryKey: ['matches', 'player', playerId, teamId],
        queryFn: async () => {
            const { data, error } = await db
                .from('matches')
                .select(`
                    *,
                    match_players!inner(
                        *,
                        players:player_id (
                            full_name,
                            avatar_url
                        )
                    )
                `)
                .eq('match_players.player_id', playerId)
                .eq('team_id', requireTeamId(teamId))
                .order('match_date', { ascending: false });

            if (error) throw error;
            return data;
        },
        enabled: !!playerId && !!teamId,
    });
}

interface CreateMatchParams {
    match: MatchInsert;
    players: TablesInsert<'match_players'>[];
    sets: {
        set: Omit<SetInsert, 'match_id'>;
        techStats?: Omit<SetTechStatsInsert, 'set_id'>[];
        tacticalStats?: Omit<SetTacticalStatsInsert, 'set_id'>[];
        pmStats?: Omit<SetPhysicalMentalStatsInsert, 'set_id'>[];
    }[];
}

export function useCreateMatch() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ match, players, sets }: CreateMatchParams) => {
            const teamId = await fetchCurrentTeamId();

            return unwrap(await api.post<MatchRow>('/api/matches', { match: { ...match, team_id: teamId }, players, sets }));
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['matches'] });
            queryClient.invalidateQueries({ queryKey: ['ratings'] });
        },
    });
}

/** A player to put in a match: into an existing row (its shot stats stay), or a new one when match_player_id is missing */
export type MatchPlayerChange = Omit<TablesInsert<'match_players'>, 'match_id'>;

export function useUpdateMatch() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ matchId, updates, players = [] }: { matchId: number; updates: MatchUpdate; players?: MatchPlayerChange[] }) => {
            unwrap(await api.put(`/api/matches/${matchId}`, { match: updates, players }));
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['matches'] });
            queryClient.invalidateQueries({ queryKey: ['ratings'] });
        },
    });
}

export function useDeleteMatch() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (id: number) => {
            const teamId = await fetchCurrentTeamId();
            unwrap(
                await db
                    .from('matches')
                    .delete()
                    .eq('match_id', id)
                    .eq('team_id', teamId)
            );
            await recomputeTeamRatingsSafe(teamId);
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['matches'] });
            queryClient.invalidateQueries({ queryKey: ['ratings'] });
        },
    });
}

// Hook to start a match
export function useStartMatch() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (matchId: number) => {
            const match: MatchUpdate = { status: 'in_progress', started_at: new Date().toISOString() };
            unwrap(await api.put(`/api/matches/${matchId}`, { match }));
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['matches'] });
        },
    });
}
