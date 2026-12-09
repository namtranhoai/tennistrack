import { Input } from '@/components/ui/input';

export interface Slot {
    playerId: string;
    guestName: string;
}

export const emptySlot = (): Slot => ({ playerId: '', guestName: '' });

export const slotFilled = (s: Slot) => !!s.playerId || !!s.guestName.trim();

/** Turn a name into a slot, linking it to a team player when the name matches. */
export function slotFromName(name: string, players: { player_id: number; full_name: string }[]): Slot {
    const n = name.trim().toLowerCase();
    const match = players.find(p => p.full_name.trim().toLowerCase() === n);
    return match ? { playerId: String(match.player_id), guestName: '' } : { playerId: '', guestName: name.trim() };
}

export function slotToPlayer(s: Slot, players: { player_id: number; full_name: string }[]): { id: number | null; name: string } {
    if (s.playerId) {
        const id = parseInt(s.playerId, 10);
        return { id, name: players.find(p => p.player_id === id)?.full_name || `Player ${id}` };
    }
    return { id: null, name: s.guestName.trim() };
}

export function PlayerSlot({
    slot,
    players,
    onChange,
    placeholder = 'Select player…',
}: {
    slot: Slot;
    players: { player_id: number; full_name: string }[];
    onChange: (patch: Partial<Slot>) => void;
    placeholder?: string;
}) {
    return (
        <div className="space-y-1">
            <select
                value={slot.playerId}
                onChange={e => onChange({ playerId: e.target.value })}
                className="flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
            >
                <option value="">{placeholder}</option>
                {players.map(p => (
                    <option key={p.player_id} value={p.player_id}>
                        {p.full_name}
                    </option>
                ))}
            </select>
            {!slot.playerId && (
                <Input
                    className="h-9"
                    placeholder="…or guest name (not rated)"
                    value={slot.guestName}
                    onChange={e => onChange({ guestName: e.target.value })}
                />
            )}
        </div>
    );
}
