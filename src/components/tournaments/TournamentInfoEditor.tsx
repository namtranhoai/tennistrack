import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUpdateTournament } from '@/hooks/useTournaments';
import type { Tournament } from '@/services/tournamentService';
import { cleanInfo, infoOf, TournamentInfoFields } from './TournamentInfo';

/** Edits the tournament's details, poster and info (Info tab, editors only). */
export default function TournamentInfoEditor({ tournament, onDone }: { tournament: Tournament; onDone: (message?: string) => void }) {
    const update = useUpdateTournament();
    const [name, setName] = useState(tournament.name);
    const [date, setDate] = useState(tournament.event_date);
    const [endDate, setEndDate] = useState(tournament.end_date ?? '');
    const [location, setLocation] = useState(tournament.location ?? '');
    const [notes, setNotes] = useState(tournament.notes ?? '');
    const [info, setInfo] = useState(infoOf(tournament));
    const [error, setError] = useState<string | null>(null);

    const save = () => {
        if (!name.trim()) return setError('Give the tournament a name.');
        if (!date) return setError('Choose a date.');
        const lastDay = endDate && endDate !== date ? endDate : null;
        if (lastDay && lastDay < date) return setError('The last day is before the first day.');
        setError(null);
        const patch: Record<string, unknown> = {
            ...cleanInfo(info),
            notes: notes.trim() || null,
        };
        // Only send the fields that are copied onto matches when they changed
        if (name.trim() !== tournament.name) patch.name = name.trim();
        if (date !== tournament.event_date) patch.event_date = date;
        if (lastDay !== (tournament.end_date ?? null)) patch.end_date = lastDay;
        if ((location.trim() || null) !== tournament.location) patch.location = location.trim() || null;
        update.mutate(
            { id: tournament.id, patch },
            {
                onSuccess: () => onDone('Tournament info saved'),
                onError: (err: any) => setError(err?.message || 'Could not save'),
            }
        );
    };

    return (
        <div className="rounded-xl border bg-white p-4 space-y-4" data-testid="tournament-info-editor">
            <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1 md:col-span-2">
                    <label className="text-sm font-medium" htmlFor="t-name">Name</label>
                    <Input id="t-name" value={name} onChange={e => setName(e.target.value)} />
                </div>
                <div className="space-y-1">
                    <label className="text-sm font-medium" htmlFor="t-date">Date</label>
                    <Input id="t-date" type="date" value={date} onChange={e => setDate(e.target.value)} />
                </div>
                <div className="space-y-1">
                    <label className="text-sm font-medium" htmlFor="t-end">Last day <span className="font-normal text-muted-foreground">(if more than one)</span></label>
                    <Input id="t-end" type="date" min={date} value={endDate} onChange={e => setEndDate(e.target.value)} />
                </div>
                <div className="space-y-1 md:col-span-2">
                    <label className="text-sm font-medium" htmlFor="t-venue">Venue</label>
                    <Input id="t-venue" placeholder="Club / courts" value={location} onChange={e => setLocation(e.target.value)} />
                </div>
                <div className="space-y-1 md:col-span-2">
                    <label className="text-sm font-medium" htmlFor="t-notes">Short note (shown under the title)</label>
                    <Input id="t-notes" placeholder="Warm-up 5 minutes, bring water…" value={notes} onChange={e => setNotes(e.target.value)} />
                </div>
            </div>
            <TournamentInfoFields teamId={tournament.team_id} value={info} onChange={setInfo} />
            {error && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
            <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => onDone()} disabled={update.isPending}>Cancel</Button>
                <Button onClick={save} disabled={update.isPending}>{update.isPending ? 'Saving…' : 'Save info'}</Button>
            </div>
        </div>
    );
}
