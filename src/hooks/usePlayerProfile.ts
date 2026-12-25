import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
    claimPlayer, getMyPlayer, getPlayerProfile, getPublicPlayerProfile, linkPlayer, setPlayerSharing,
} from '../services/playerProfileService';
import { useTeamId } from './useTeamId';

export function usePlayerProfile(playerId: number) {
    return useQuery({
        queryKey: ['playerProfile', playerId],
        queryFn: () => getPlayerProfile(playerId),
        enabled: playerId > 0,
    });
}

export function usePublicPlayerProfile(token: string | undefined) {
    return useQuery({
        queryKey: ['publicPlayerProfile', token],
        queryFn: () => getPublicPlayerProfile(token!),
        enabled: !!token,
        refetchInterval: 60_000,
    });
}

/** The signed-in user's own player in the current team, or null. */
export function useMyPlayer() {
    const teamId = useTeamId();
    return useQuery({
        queryKey: ['myPlayer', teamId],
        queryFn: () => getMyPlayer(teamId!),
        enabled: !!teamId,
        staleTime: 60_000,
    });
}

function useProfileMutation<V>(fn: (v: V) => Promise<unknown>) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: fn,
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ['playerProfile'] });
            qc.invalidateQueries({ queryKey: ['myPlayer'] });
            qc.invalidateQueries({ queryKey: ['sessions'] });
        },
    });
}

export const useLinkPlayer = () => useProfileMutation((v: { playerId: number; userId: string | null }) => linkPlayer(v.playerId, v.userId));
export const useClaimPlayer = () => useProfileMutation((playerId: number) => claimPlayer(playerId));
export const useSharePlayer = () => useProfileMutation((v: { playerId: number; enabled: boolean }) => setPlayerSharing(v.playerId, v.enabled));
