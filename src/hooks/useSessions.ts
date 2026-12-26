import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/db';
import { requireTeamId, unwrap } from '../lib/query';
import { useTeamId } from './useTeamId';

export interface SessionPerson {
    player_id: number;
    name: string;
}

/** name is null when the player was deleted */
export interface RoundPerson {
    player_id: number;
    name: string | null;
}

export interface SessionGame {
    court: number;
    a: RoundPerson[];
    b: RoundPerson[];
    /** From the match that was entered for this game; the score has side a first */
    result: { match_id: number; winner: 'a' | 'b' | null; score: string | null } | null;
}

export interface SessionRound {
    round_no: number;
    courts: number;
    format: 'singles' | 'doubles';
    mode: 'balanced' | 'random';
    games: SessionGame[];
    resting: RoundPerson[];
}

export interface ClubSession {
    id: number;
    series_id: number;
    session_date: string;
    title: string;
    start_time: string;
    end_time: string;
    location: string | null;
    /** null = no limit */
    capacity: number | null;
    notes: string | null;
    cancelled: boolean;
    cancel_reason: string | null;
    started: boolean;
    /** With a spot, in the order they signed up */
    going: SessionPerson[];
    waiting: SessionPerson[];
    not_going: SessionPerson[];
    /** The day has come: attendance can be taken */
    check_in: boolean;
    /** Player ids; all of them are in going or waiting */
    present: number[];
    rounds: SessionRound[];
}

export interface SeriesInput {
    title: string;
    /** 1 = Monday */
    weekday: number;
    start_time: string;
    end_time: string;
    location: string | null;
    capacity: number | null;
    notes: string | null;
    starts_on: string;
    ends_on: string | null;
}

export interface SessionSeries extends SeriesInput {
    id: number;
}

export interface SessionOverview {
    /** The player linked to the signed-in account */
    me: SessionPerson | null;
    series: SessionSeries[];
    sessions: ClubSession[];
}

export type Answer = 'going' | 'not_going' | null;

/** The upcoming sessions and the weekly schedule. Past dates are in usePastSessions. */
export function useSessions() {
    const teamId = useTeamId();
    return useQuery({
        queryKey: ['sessions', teamId, 'upcoming'],
        queryFn: async () => unwrap(await api.get<SessionOverview>(`/api/teams/${requireTeamId(teamId)}/sessions`)),
        enabled: !!teamId,
        // On the day itself people wait for the pairs
        refetchInterval: query => (query.state.data?.sessions.some(s => s.check_in && !s.cancelled) ? 30_000 : false),
    });
}

/** The sessions held in the last 12 weeks, newest first. */
export function usePastSessions(enabled: boolean) {
    const teamId = useTeamId();
    return useQuery({
        queryKey: ['sessions', teamId, 'past'],
        queryFn: async () => unwrap(await api.get<SessionOverview>(`/api/teams/${requireTeamId(teamId)}/sessions?past=1`)),
        enabled: enabled && !!teamId,
    });
}

function useSessionMutation<V>(send: (values: V, teamId: string | null) => Promise<unknown>) {
    const teamId = useTeamId();
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (values: V) => send(values, teamId),
        // Also after an error: the session may have changed in the meantime
        onSettled: () => queryClient.invalidateQueries({ queryKey: ['sessions'] }),
    });
}

/** Without playerId: for yourself. */
export const useAnswerSession = () =>
    useSessionMutation(async ({ id, status, playerId }: { id: number; status: Answer; playerId?: number }) =>
        unwrap(await api.put(`/api/sessions/${id}/rsvp`, { status, player_id: playerId })));

export const useMarkPresent = () =>
    useSessionMutation(async ({ id, playerIds, present }: { id: number; playerIds: number[]; present: boolean }) =>
        unwrap(await api.put(`/api/sessions/${id}/attendance`, { player_ids: playerIds, present })));

/** The next round, or the last one again with `replace`. */
export const useMakeRound = () =>
    useSessionMutation(async ({ id, ...body }: { id: number; replace: boolean } & Pick<SessionRound, 'round_no' | 'courts' | 'format' | 'mode'>) =>
        unwrap(await api.post(`/api/sessions/${id}/rounds`, body)));

export const useDeleteRound = () =>
    useSessionMutation(async ({ id, roundNo }: { id: number; roundNo: number }) => unwrap(await api.delete(`/api/sessions/${id}/rounds/${roundNo}`)));

export const useSwapPlayers = () =>
    useSessionMutation(async ({ id, roundNo, playerIds }: { id: number; roundNo: number; playerIds: [number, number] }) =>
        unwrap(await api.post(`/api/sessions/${id}/rounds/${roundNo}/swap`, { player_ids: playerIds })));

export const useCancelSession = () =>
    useSessionMutation(async ({ id, ...body }: { id: number; cancelled: boolean; reason?: string }) =>
        unwrap(await api.post(`/api/sessions/${id}/cancel`, body)));

export const useSaveSeries = () =>
    useSessionMutation(async ({ id, values }: { id?: number; values: SeriesInput }, teamId) =>
        unwrap(id ? await api.patch(`/api/session-series/${id}`, values) : await api.post(`/api/teams/${requireTeamId(teamId)}/session-series`, values)));

export const useStopSeries = () => useSessionMutation(async (id: number) => unwrap(await api.delete(`/api/session-series/${id}`)));
