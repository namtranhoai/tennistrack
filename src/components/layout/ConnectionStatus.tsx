import { tr } from '@/lib/i18n';
import { AlertTriangle, UploadCloud, WifiOff } from 'lucide-react';
import { useOutboxSync } from '@/hooks/useOutboxSync';
import { usePlayers } from '@/hooks/usePlayers';
import { useReachable } from '@/lib/connection';
import { discardFailed, retryFailed, useOutbox } from '@/lib/outbox';

/** Says when there is no connection, and what on this device has not reached the server. */
export default function ConnectionStatus() {
    useOutboxSync();
    usePlayers(); // so a result can be entered offline (Quick Result needs the list)
    const reachable = useReachable();
    const { entries } = useOutbox();
    const failed = entries.filter(e => e.error);

    const handleDiscard = () => {
        if (window.confirm(tr('Delete the changes that could not be saved? This cannot be undone.'))) discardFailed();
    };

    return (
        <div aria-live="polite" className="sticky top-14 z-20 lg:top-0 print:hidden">
            {!reachable && (
                <div className="flex items-start gap-2 bg-amber-100 px-4 py-2 text-sm text-amber-900">
                    <WifiOff className="mt-0.5 h-4 w-4 shrink-0" />
                    <p>
                        <strong>{tr('No connection.')}</strong>{' '}
                        {entries.length > 0
                            ? tr('Waiting on this device: {n}. Sent automatically when the connection is back.', { n: entries.length })
                            : tr('You see the last saved data. Live scores, stats and quick results can still be entered.')}
                    </p>
                </div>
            )}
            {reachable && entries.some(e => e.kind === 'newMatch' && !e.error) && (
                <div className="flex items-start gap-2 bg-blue-50 px-4 py-2 text-sm text-blue-900">
                    <UploadCloud className="mt-0.5 h-4 w-4 shrink-0" />
                    <p>{tr('Sending saved results…')}</p>
                </div>
            )}
            {failed.length > 0 && (
                <div role="alert" className="flex items-start gap-2 bg-red-50 px-4 py-2 text-sm text-red-900">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>
                        <p className="font-semibold">{tr('The server did not accept these changes. They are still on this device.')}</p>
                        <ul>
                            {failed.map(e => <li key={e.key}>{tr('{label}: {error}', { label: e.label, error: e.error })}</li>)}
                        </ul>
                        <div className="mt-1 flex gap-4">
                            <button className="font-semibold underline" onClick={retryFailed}>{tr('Try again')}</button>
                            <button className="underline" onClick={handleDiscard}>{tr('Delete them')}</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
