import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { db } from '../lib/db';
import { fetchCurrentTeamId, requireTeamId, unwrap } from '../lib/query';
import type { Tables, TablesInsert, TablesUpdate } from '../types/db';
import { useTeamId } from './useTeamId';
import { recomputeTeamRatingsSafe } from '../services/ratingService';

type Player = Tables<'players'>;
type PlayerInsert = TablesInsert<'players'>;
type PlayerUpdate = TablesUpdate<'players'>;

export function usePlayers() {
    const teamId = useTeamId();

    return useQuery<Player[]>({
        queryKey: ['players', teamId],
        queryFn: async () => unwrap(
            await db
                .from<Player[]>('players')
                .select('*')
                .eq('team_id', requireTeamId(teamId))
                .order('full_name')
        ),
        enabled: !!teamId,
    });
}

export function usePlayer(id: number) {
    const teamId = useTeamId();

    return useQuery<Player>({
        queryKey: ['players', id, teamId],
        queryFn: async () => unwrap(
            await db
                .from<Player>('players')
                .select('*')
                .eq('player_id', id)
                .eq('team_id', requireTeamId(teamId))
                .single()
        ),
        enabled: !!id && !!teamId,
    });
}

export function useCreatePlayer() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (newPlayer: PlayerInsert) => {
            const teamId = await fetchCurrentTeamId();
            return unwrap(
                await db
                    .from<Player>('players')
                    .insert({ ...newPlayer, team_id: teamId })
                    .select()
                    .single()
            );
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['players'] });
        },
    });
}

export function useUpdatePlayer() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ id, updates }: { id: number; updates: PlayerUpdate }) => {
            const teamId = await fetchCurrentTeamId();
            return unwrap(
                await db
                    .from<Player>('players')
                    .update(updates)
                    .eq('player_id', id)
                    .eq('team_id', teamId)
                    .select()
                    .single()
            );
        },
        onSuccess: (data) => {
            queryClient.invalidateQueries({ queryKey: ['players'] });
            queryClient.invalidateQueries({ queryKey: ['players', data.player_id] });
        },
    });
}

export function useDeletePlayer() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (id: number) => {
            const teamId = await fetchCurrentTeamId();
            unwrap(
                await db
                    .from('players')
                    .delete()
                    .eq('player_id', id)
                    .eq('team_id', teamId)
            );
            // The player's matches stay, now against a guest
            await recomputeTeamRatingsSafe(teamId);
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['players'] });
            queryClient.invalidateQueries({ queryKey: ['matches'] });
            queryClient.invalidateQueries({ queryKey: ['ratings'] });
        },
    });
}
