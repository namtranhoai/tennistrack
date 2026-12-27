import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/db';
import { requireTeamId, unwrap } from '../lib/query';
import { useTeamId } from './useTeamId';

export interface FundTransaction {
    /** null for payments of dues: those are changed in the dues */
    id: number | null;
    kind: 'income' | 'expense' | 'dues';
    date: string;
    amount_cents: number;
    description: string;
    /** Only admins get it */
    recorded_by: string | null;
    dues_id?: number;
    /** How many people paid that day */
    people?: number;
}

export interface FundCharge {
    id: number;
    /** null when the player was deleted */
    player_id: number | null;
    name: string;
    amount_cents: number;
    paid_on: string | null;
}

export interface FundDues {
    id: number;
    title: string;
    due_date: string | null;
    notes: string | null;
    people: number;
    paid: number;
    total_cents: number;
    paid_cents: number;
    /** What the signed-in person owes for it */
    mine: { amount_cents: number; paid_on: string | null } | null;
    /** Only admins get it */
    charges: FundCharge[] | null;
}

export interface Fund {
    balance_cents: number;
    me: { player_id: number; name: string } | null;
    transactions: FundTransaction[];
    dues: FundDues[];
}

export interface EntryInput {
    kind: 'income' | 'expense';
    entry_date: string;
    amount_cents: number;
    description: string;
}

export interface DuesInput {
    title: string;
    due_date: string | null;
    notes: string | null;
}

export interface PeopleInput {
    player_ids: number[];
    /** For each person */
    amount_cents: number;
}

export function useFund() {
    const teamId = useTeamId();
    return useQuery({
        queryKey: ['fund', teamId],
        queryFn: async () => unwrap(await api.get<Fund>(`/api/teams/${requireTeamId(teamId)}/fund`)),
        enabled: !!teamId,
    });
}

function useFundMutation<V, R>(send: (values: V, teamId: string | null) => Promise<R>) {
    const teamId = useTeamId();
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (values: V) => send(values, teamId),
        // Also after an error: another admin may have changed it in the meantime
        onSettled: () => queryClient.invalidateQueries({ queryKey: ['fund'] }),
    });
}

export const useSaveEntry = () =>
    useFundMutation(async ({ id, values }: { id?: number; values: EntryInput }, teamId) =>
        unwrap(id ? await api.patch(`/api/fund/entries/${id}`, values) : await api.post(`/api/teams/${requireTeamId(teamId)}/fund/entries`, values)));

export const useDeleteEntry = () => useFundMutation(async (id: number) => unwrap(await api.delete(`/api/fund/entries/${id}`)));

export const useCreateDues = () =>
    useFundMutation(async (values: DuesInput & PeopleInput, teamId) => unwrap(await api.post(`/api/teams/${requireTeamId(teamId)}/fund/dues`, values)));

export const useUpdateDues = () =>
    useFundMutation(async ({ id, values }: { id: number; values: DuesInput }) => unwrap(await api.patch(`/api/fund/dues/${id}`, values)));

export const useDeleteDues = () => useFundMutation(async (id: number) => unwrap(await api.delete(`/api/fund/dues/${id}`)));

export const useAddToDues = () =>
    useFundMutation(async ({ id, ...body }: { id: number } & PeopleInput) => unwrap(await api.post(`/api/fund/dues/${id}/people`, body)));

export const useRemindDues = () =>
    useFundMutation(async (id: number) => unwrap(await api.post<{ told: number }>(`/api/fund/dues/${id}/remind`, {})));

export const useUpdateCharge = () =>
    useFundMutation(async ({ id, ...body }: { id: number } & ({ paid_on: string | null } | { amount_cents: number })) =>
        unwrap(await api.patch(`/api/fund/charges/${id}`, body)));

export const useRemoveCharge = () => useFundMutation(async (id: number) => unwrap(await api.delete(`/api/fund/charges/${id}`)));
