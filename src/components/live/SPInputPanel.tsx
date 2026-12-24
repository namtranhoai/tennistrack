import { tr } from '@/lib/i18n';
import { useSPInput } from '../../hooks/useSPInput';
import { useReachable } from '../../lib/connection';
import EventTapBar from './EventTapBar';
import DetailedStatsAccordion from './DetailedStatsAccordion';

interface SPInputPanelProps {
    matchId: number;
    setId: number;
    matchPlayerId: number;
    playerName?: string;
    playerAvatar?: string;
    setNumber?: number;
}

export default function SPInputPanel({ matchId, setId, matchPlayerId, playerName, playerAvatar, setNumber }: SPInputPanelProps) {
    const {
        state,
        incrementEvent,
        decrementEvent,
        updateDetailedStats,
        deriveDetailedStats,
        saveDetailedStats,
        loadError,
        isWaiting,
        isSavingStats,
    } = useSPInput(matchId, setId, matchPlayerId, tr('Stats of {name}', { name: playerName ?? '' }));
    const reachable = useReachable();

    if (loadError) {
        return (
            <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-800">
                <p>{tr('The stats could not be loaded: {message}', { message: loadError })}</p>
            </div>
        );
    }

    if (!state) {
        return (
            <div className="bg-white rounded-lg shadow-md p-6">
                <div className="flex items-center justify-center h-32">
                    <div className="text-center">
                        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-green-600 mx-auto mb-2"></div>
                        <p className="text-gray-600">{tr('Loading stats...')}</p>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <p role="status" className={`-mb-4 text-sm ${isWaiting && !reachable ? 'text-amber-800' : 'text-gray-500'}`}>
                {!isWaiting ? tr('All stats saved') : reachable ? tr('Saving...') : tr('Saved on this device. Sent when the connection is back.')}
            </p>

            {/* Event Tap Bar */}
            <EventTapBar
                counters={state.eventCounters}
                onIncrement={incrementEvent}
                onDecrement={decrementEvent}
                playerName={playerName}
                playerAvatar={playerAvatar}
                setNumber={setNumber}
            />

            {/* Detailed Stats */}
            <DetailedStatsAccordion
                stats={state.detailedStats}
                onUpdate={updateDetailedStats}
                onSave={saveDetailedStats}
                onDerive={deriveDetailedStats}
                isSaving={isSavingStats}
            />
        </div>
    );
}
