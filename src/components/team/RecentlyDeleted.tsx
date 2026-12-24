import { dateLocale, tr } from '@/lib/i18n';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { listDeleted, restoreDeleted } from '@/services/teamService';

/** Deleted matches and players an admin can bring back. Hidden while there are none. */
export function RecentlyDeleted({ teamId }: { teamId: string }) {
    const queryClient = useQueryClient();
    const { data: items = [] } = useQuery({ queryKey: ['deletedItems', teamId], queryFn: () => listDeleted(teamId) });
    const restore = useMutation({
        mutationFn: (id: number) => restoreDeleted(teamId, id),
        onSettled: () => queryClient.invalidateQueries(), // matches, players, ratings and this list
    });

    if (items.length === 0 && !restore.isError) return null;

    return (
        <section aria-labelledby="deleted-heading">
            <h2 id="deleted-heading" className="text-xl font-semibold text-gray-900">{tr('Recently deleted ({n})', { n: items.length })}</h2>
            <p className="mb-4 text-sm text-gray-600">{tr('Matches and players can be restored for 90 days.')}</p>
            {restore.isError && <p role="alert" className="mb-3 text-sm text-red-600">{restore.error.message}</p>}
            <ul className="divide-y divide-gray-200 rounded-lg bg-white shadow">
                {items.map(item => (
                    <li key={item.id} data-testid="deleted-item" className="flex items-center gap-3 px-4 py-3 sm:px-6">
                        <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-gray-900">{item.label}</p>
                            <p className="text-xs text-gray-500">
                                {tr('{x} · deleted {deleted_at}{x2}', { x: item.kind === 'match' ? tr('Match') : tr('Player'), deleted_at: new Date(item.deleted_at).toLocaleDateString(dateLocale), x2: item.deleted_by_name && tr(' by {deleted_by_name}', { deleted_by_name: item.deleted_by_name }) })}
                            </p>
                        </div>
                        <Button size="sm" variant="outline" className="shrink-0 gap-1.5" disabled={restore.isPending} onClick={() => restore.mutate(item.id)}>
                            <RotateCcw className="h-4 w-4" /> {tr('Restore')}
                        </Button>
                    </li>
                ))}
            </ul>
        </section>
    );
}
