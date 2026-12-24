import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { cn } from '@/lib/utils';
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
        return { id, name: players.find(p => p.player_id === id)?.full_name || tr('Player {id}', { id }) };
    }
    return { id: null, name: s.guestName.trim() };
}

const GUEST = '__guest';

/**
 * Pick a team player, or switch to a guest name (not rated). The guest box only
 * appears when "Guest" is chosen, so the usual case is a single tap.
 */
export function PlayerSlot({
    slot,
    players,
    onChange,
    placeholder = tr('Select player…'),
    taken,
    className,
}: {
    slot: Slot;
    players: { player_id: number; full_name: string }[];
    onChange: (patch: Partial<Slot>) => void;
    placeholder?: string;
    /** Player ids already used elsewhere in the form (shown but disabled) */
    taken?: Set<string>;
    className?: string;
}) {
    const [guestMode, setGuestMode] = useState(!slot.playerId && !!slot.guestName);
    const showGuest = !slot.playerId && (guestMode || !!slot.guestName);

    return (
        <div className={cn('space-y-1', className)}>
            <select
                value={showGuest ? GUEST : slot.playerId}
                onChange={e => {
                    const v = e.target.value;
                    if (v === GUEST) {
                        setGuestMode(true);
                        onChange({ playerId: '' });
                    } else {
                        setGuestMode(false);
                        onChange({ playerId: v, guestName: '' });
                    }
                }}
                className={cn(
                    'flex h-11 w-full rounded-md border border-input bg-background px-3 text-sm',
                    !slot.playerId && !showGuest && 'text-muted-foreground'
                )}
            >
                <option value="">{placeholder}</option>
                {players.map(p => (
                    <option key={p.player_id} value={p.player_id} disabled={taken?.has(String(p.player_id)) && slot.playerId !== String(p.player_id)}>
                        {p.full_name}
                    </option>
                ))}
                <option value={GUEST}>{tr('+ Guest (not on the team)…')}</option>
            </select>
            {showGuest && (
                <Input
                    autoFocus={guestMode && !slot.guestName}
                    className="h-11"
                    placeholder={tr('Guest name (not rated)')}
                    value={slot.guestName}
                    onChange={e => onChange({ guestName: e.target.value })}
                />
            )}
        </div>
    );
}
