import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/db';
import { requireTeamId, unwrap } from '../lib/query';
import { useTeamId } from './useTeamId';

export interface SessionPerson {
    player_id: number;
    name: string;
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

/** The upcoming sessions and the weekly schedule. Past dates are not included. */
export function useSessions() {
    const teamId = useTeamId();
    return useQuery({
        queryKey: ['sessions', teamId],
        queryFn: async () => unwrap(await api.get<SessionOverview>(`/api/teams/${requireTeamId(teamId)}/sessions`)),
        enabled: !!teamId,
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

export const useCancelSession = () =>
    useSessionMutation(async ({ id, ...body }: { id: number; cancelled: boolean; reason?: string }) =>
        unwrap(await api.post(`/api/sessions/${id}/cancel`, body)));

export const useSaveSeries = () =>
    useSessionMutation(async ({ id, values }: { id?: number; values: SeriesInput }, teamId) =>
        unwrap(id ? await api.patch(`/api/session-series/${id}`, values) : await api.post(`/api/teams/${requireTeamId(teamId)}/session-series`, values)));

export const useStopSeries = () => useSessionMutation(async (id: number) => unwrap(await api.delete(`/api/session-series/${id}`)));
