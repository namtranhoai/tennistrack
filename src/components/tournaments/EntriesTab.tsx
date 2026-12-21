import { useMemo, useState } from 'react';
import { Check, Download, Link2, Pencil, Plus, UserPlus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { usePlayers } from '@/hooks/usePlayers';
import { TournamentActions, useEntryContacts, useMyEntries, useUpdatePair, useUpdateTournament } from '@/hooks/useTournaments';
import { useMyPlayer } from '@/hooks/usePlayerProfile';
import { EventChips } from '@/components/tournaments/TournamentViews';
import { emptySlot, PlayerSlot, Slot, slotFilled, slotToPlayer } from '@/components/tournaments/PlayerSlot';
import RegisterForm, { deadlineLabel, registrationState, StatusPill } from '@/components/tournaments/RegisterForm';
import { pairLabel } from '@/lib/tournament';
import { toCsv } from '@/lib/csv';
import type { EntryContact, TournamentBundle, TournamentEvent, TournamentPair } from '@/services/tournamentService';
import { cn } from '@/lib/utils';

/** Who plays: registration settings and the entries of each event (organiser), or sign-up and the list (everyone else). */
export default function EntriesTab({ bundle, actions, canEdit, onDone, onPublicLink }: {
    bundle: TournamentBundle;
    actions: TournamentActions;
    canEdit: boolean;
    onDone: (message: string) => void;
    onPublicLink: () => void;
}) {
    const [chosen, setChosen] = useState<number | null>(null);
    const event = bundle.events.find(e => e.id === chosen) ?? bundle.events[0];
    const { data: contacts } = useEntryContacts(bundle.tournament.id, canEdit);
    const state = registrationState(bundle.tournament, bundle.events);

    if (!event) return <p className="rounded-xl border bg-white p-6 text-center text-sm text-muted-foreground">Add an event first; people enter an event.</p>;
    return (
        <div className="space-y-5">
            {canEdit && <RegistrationSettings bundle={bundle} onDone={onDone} onPublicLink={onPublicLink} />}
            <SelfRegistration bundle={bundle} actions={actions} open={state === 'open'} canEdit={canEdit} />
            {bundle.events.length > 1 && (
                <EventChips
                    events={bundle.events} value={event.id} onChange={setChosen}
                    badge={e => {
                        const n = bundle.pairs.filter(p => p.event_id === e.id && p.status === 'confirmed').length;
                        const waiting = canEdit ? bundle.pairs.filter(p => p.event_id === e.id && p.status === 'pending').length : 0;
                        return <span className="ml-1.5 opacity-70">{n}{waiting > 0 && ` +${waiting}`}</span>;
                    }}
                />
            )}
            {canEdit ? (
                <EntryManager key={event.id} bundle={bundle} event={event} actions={actions} contacts={contacts ?? []} onDone={onDone} />
            ) : (
                <EntryList pairs={bundle.pairs.filter(p => p.event_id === event.id)} />
            )}
        </div>
    );
}

/** Names only: confirmed entries and the waiting list. */
export function EntryList({ pairs }: { pairs: TournamentPair[] }) {
    const confirmed = pairs.filter(p => p.status === 'confirmed');
    const waitlist = pairs.filter(p => p.status === 'waitlist');
    if (!confirmed.length && !waitlist.length) return <p className="rounded-xl border bg-white p-6 text-center text-sm text-muted-foreground">No entries yet.</p>;
    return (
        <div className="space-y-4">
            <ol className="divide-y rounded-xl border bg-white text-sm">
                {confirmed.map((p, i) => <li key={p.id} className="flex gap-3 px-4 py-2.5"><span className="w-5 text-right text-muted-foreground">{i + 1}</span><span className="font-medium">{pairLabel(p)}</span></li>)}
            </ol>
            {waitlist.length > 0 && (
                <div>
                    <p className="mb-1 text-sm font-medium">Waiting list</p>
                    <ol className="divide-y rounded-xl border bg-white text-sm">
                        {waitlist.map((p, i) => <li key={p.id} className="flex gap-3 px-4 py-2.5"><span className="w-5 text-right text-muted-foreground">{i + 1}</span>{pairLabel(p)}</li>)}
                    </ol>
                </div>
            )}
        </div>
    );
}

/** "Register" for the signed-in person, and the entries they already have. */
function SelfRegistration({ bundle, actions, open, canEdit }: { bundle: TournamentBundle; actions: TournamentActions; open: boolean; canEdit: boolean }) {
    const { data: mine = [] } = useMyEntries(bundle.tournament.id);
    const { data: me } = useMyPlayer();
    const [show, setShow] = useState(false);
    const active = mine.filter(m => m.status !== 'withdrawn' && m.status !== 'declined');
    if (!open && !active.length) return null;
    return (
        <div className="space-y-3 rounded-xl border bg-white p-4">
            <div className="flex flex-wrap items-center gap-3">
                <p className="flex-1 text-sm font-medium">{active.length ? 'Your entries' : canEdit ? 'Playing yourself?' : 'Registration is open'}</p>
                {open && <Button size="sm" variant={canEdit ? 'outline' : 'default'} onClick={() => setShow(v => !v)}><UserPlus className="mr-1 h-4 w-4" /> {show ? 'Close' : 'Register me'}</Button>}
            </div>
            {active.map(m => {
                const p = bundle.pairs.find(x => x.id === m.pair_id);
                return (
                    <div key={m.pair_id} className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="min-w-0 flex-1">{bundle.events.find(e => e.id === m.event_id)?.name}: <strong>{p ? pairLabel(p) : ''}</strong></span>
                        <StatusPill status={m.status} />
                        {m.manage_token && <a className="text-xs underline" href={`/entry/${m.manage_token}`}>Details</a>}
                    </div>
                );
            })}
            {show && open && <RegisterForm bundle={bundle} self={me?.full_name ?? ''} onRegister={input => actions.register.mutateAsync(input)} />}
        </div>
    );
}

const toLocalInput = (iso: string | null | undefined) => {
    if (!iso) return '';
    const d = new Date(iso);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

function RegistrationSettings({ bundle, onDone, onPublicLink }: { bundle: TournamentBundle; onDone: (m: string) => void; onPublicLink: () => void }) {
    const t = bundle.tournament;
    const update = useUpdateTournament();
    const [deadline, setDeadline] = useState(toLocalInput(t.registration_deadline));
    const [info, setInfo] = useState(t.registration_info ?? '');
    const state = registrationState(t, bundle.events);
    const save = (patch: Parameters<typeof update.mutate>[0]['patch'], message: string) => update.mutate({ id: t.id, patch }, { onSuccess: () => onDone(message) });
    const detailsChanged = deadline !== toLocalInput(t.registration_deadline) || info !== (t.registration_info ?? '');

    // Nothing left to sign up for
    if (bundle.events.every(e => e.drawn_at)) {
        return <p className="text-sm text-muted-foreground" data-testid="registration-settings">Registration is closed: every event has its draw.</p>;
    }
    return (
        <section className="space-y-4 rounded-xl border bg-white p-4" data-testid="registration-settings">
            <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-[12rem] flex-1">
                    <h3 className="font-semibold">
                        Registration is {state === 'open' ? 'open' : 'closed'}
                        <span className={cn('ml-2 inline-block h-2.5 w-2.5 rounded-full', state === 'open' ? 'bg-green-500' : 'bg-gray-300')} />
                    </h3>
                    <p className="text-sm text-muted-foreground">
                        {state === 'open'
                            ? `People can sign up${t.public_token ? ' with the public link' : ' in the app only. Create a public link for people without an account'}${t.registration_deadline ? `, until ${deadlineLabel(t.registration_deadline)}` : ''}.`
                            : state === 'ended' ? 'The deadline has passed.' : 'You can still add entries yourself.'}
                    </p>
                </div>
                <Button size="sm" variant={t.registration_open ? 'outline' : 'default'} disabled={update.isPending} onClick={() => save({ registration_open: !t.registration_open }, t.registration_open ? 'Registration closed' : 'Registration is open')}>
                    {t.registration_open ? 'Close registration' : 'Open registration'}
                </Button>
                <Button size="sm" variant="outline" onClick={onPublicLink}><Link2 className="mr-1 h-4 w-4" /> {t.public_token ? 'Copy link' : 'Create public link'}</Button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
                <label className="block space-y-1">
                    <span className="text-sm font-medium">New sign-ups</span>
                    <select
                        className="flex h-10 w-full rounded-md border border-input bg-background px-2 text-sm" value={t.registration_mode ?? 'auto'} disabled={update.isPending}
                        onChange={e => save({ registration_mode: e.target.value as 'auto' | 'manual' }, 'Saved')}
                    >
                        <option value="auto">Confirmed at once, waiting list when full</option>
                        <option value="manual">I approve each one</option>
                    </select>
                </label>
                <label className="block space-y-1">
                    <span className="text-sm font-medium">Deadline <span className="font-normal text-muted-foreground">(optional)</span></span>
                    <Input type="datetime-local" value={deadline} onChange={e => setDeadline(e.target.value)} />
                </label>
                <label className="block space-y-1 sm:col-span-2">
                    <span className="text-sm font-medium">Payment and other instructions <span className="font-normal text-muted-foreground">(shown after someone registers)</span></span>
                    <textarea className="min-h-[64px] w-full rounded-md border border-input bg-background p-3 text-sm" maxLength={2000} value={info} onChange={e => setInfo(e.target.value)} placeholder="E-transfer the fee to… with your name" />
                </label>
            </div>
            {update.error && <p className="text-sm text-red-700">{(update.error as Error).message}</p>}
            {detailsChanged && (
                <Button size="sm" disabled={update.isPending} onClick={() => save({ registration_deadline: deadline ? new Date(deadline).toISOString() : null, registration_info: info.trim() || null }, 'Registration details saved')}>
                    Save details
                </Button>
            )}
        </section>
    );
}

function EntryManager({ bundle, event, actions, contacts, onDone }: { bundle: TournamentBundle; event: TournamentEvent; actions: TournamentActions; contacts: EntryContact[]; onDone: (m: string) => void }) {
    const { data: players = [] } = usePlayers();
    const updatePair = useUpdatePair();
    const [adding, setAdding] = useState(false);
    const [slots, setSlots] = useState<[Slot, Slot]>([emptySlot(), emptySlot()]);
    const [editing, setEditing] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);

    const doubles = event.format === 'doubles';
    const pairs = bundle.pairs.filter(p => p.event_id === event.id);
    const contactOf = new Map(contacts.map(c => [c.pair_id, c]));
    const inDraw = useMemo(() => new Set(bundle.matches.flatMap(m => [m.pair_a_id, m.pair_b_id])), [bundle.matches]);
    const drawn = bundle.matches.some(m => m.event_id === event.id);
    const by = (s: TournamentPair['status']) => pairs.filter(p => p.status === s);
    const confirmed = by('confirmed');
    const over = event.max_entries != null && confirmed.length > event.max_entries;
    const taken = new Set(pairs.filter(p => p.status !== 'withdrawn' && p.status !== 'declined' && p.id !== editing).flatMap(p => [p.player1_id, p.player2_id]).filter(Boolean).map(String));
    slots.forEach(s => s.playerId && taken.add(s.playerId));
    const single = pairs.filter(p => doubles && !p.player2_name && (p.status === 'pending' || p.status === 'waitlist'));

    const run = (promise: Promise<unknown>, message: string) => {
        setError(null);
        promise.then(() => onDone(message), (e: Error) => setError(e.message || 'Could not save'));
    };
    const patch = (p: TournamentPair, body: Parameters<typeof actions.patchEntry.mutate>[0]['patch'], message: string) => run(actions.patchEntry.mutateAsync({ pairId: p.id, patch: body }), message);

    const add = () => {
        const person = (s: Slot) => (s.playerId ? { id: Number(s.playerId) } : { name: s.guestName });
        setError(null);
        actions.addEntry.mutateAsync({ event_id: event.id, player1: person(slots[0]), player2: doubles && slotFilled(slots[1]) ? person(slots[1]) : null })
            .then(() => { setSlots([emptySlot(), emptySlot()]); onDone('Entry added'); }, (e: Error) => setError(e.message));
    };

    const startEdit = (p: TournamentPair) => {
        const toSlot = (id: number | null, name: string | null): Slot => (id ? { playerId: String(id), guestName: '' } : { playerId: '', guestName: name || '' });
        setSlots([toSlot(p.player1_id, p.player1_name), toSlot(p.player2_id, p.player2_name)]);
        setAdding(false);
        setEditing(p.id);
        setError(null);
    };
    const savePair = (p: TournamentPair, next: [Slot, Slot]) => {
        if (!slotFilled(next[0]) || (doubles && p.player2_name && !slotFilled(next[1]))) return setError('Fill in every player.');
        const a = slotToPlayer(next[0], players);
        const b = doubles && slotFilled(next[1]) ? slotToPlayer(next[1], players) : null;
        if (b && ((a.id && a.id === b.id) || a.name.toLowerCase() === b.name.toLowerCase())) return setError('A pair needs two different players.');
        const others = pairs.filter(x => x.id !== p.id && x.status !== 'withdrawn' && x.status !== 'declined').flatMap(x => [x.player1_id, x.player2_id]);
        if ((a.id && others.includes(a.id)) || (b?.id && others.includes(b.id))) return setError('That player is already in this event.');
        run(
            updatePair.mutateAsync({ pair: { ...p, player1_id: a.id, player1_name: a.name, player2_id: b?.id ?? null, player2_name: b?.name ?? null }, matches: bundle.matches })
                .then(() => { setEditing(null); setSlots([emptySlot(), emptySlot()]); }),
            'Entry saved'
        );
    };

    /** A typed name that is exactly a team player's: offer to connect them, so matches count for Elo. */
    const linkable = (p: TournamentPair) => {
        const find = (id: number | null, name: string | null) => (id || !name ? undefined : players.find(x => x.full_name.trim().toLowerCase() === name.trim().toLowerCase() && !taken.has(String(x.player_id))));
        return [find(p.player1_id, p.player1_name), find(p.player2_id, p.player2_name)] as const;
    };

    const exportCsv = () => {
        const rows = pairs.map(p => {
            const c = contactOf.get(p.id);
            return [p.seed, p.player1_name, p.player2_name, p.status, p.paid ? 'yes' : 'no', p.checked_in_at ? 'yes' : 'no', c?.phone, c?.email, c?.note];
        });
        const csv = toCsv([['No.', 'Player 1', 'Player 2', 'Status', 'Paid', 'Checked in', 'Phone', 'Email', 'Note'], ...rows]);
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = `${bundle.tournament.name} - ${event.name}.csv`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const busy = actions.patchEntry.isPending || updatePair.isPending || actions.mergeEntries.isPending;
    const row = (p: TournamentPair, index?: number) => {
        const c = contactOf.get(p.id);
        if (editing === p.id) {
            return (
                <li key={p.id} className="space-y-2 p-3">
                    <div className={cn('grid gap-2', doubles && 'sm:grid-cols-2')}>
                        <PlayerSlot slot={slots[0]} players={players} taken={taken} onChange={x => setSlots(s => [{ ...s[0], ...x }, s[1]])} />
                        {doubles && <PlayerSlot slot={slots[1]} players={players} taken={taken} onChange={x => setSlots(s => [s[0], { ...s[1], ...x }])} placeholder="Select partner…" />}
                    </div>
                    <p className="text-xs text-muted-foreground">Also changes the matches of this entry, including results already entered.</p>
                    <div className="flex gap-2">
                        <Button size="sm" onClick={() => savePair(p, slots)} disabled={busy}>Save</Button>
                        <Button size="sm" variant="ghost" onClick={() => { setEditing(null); setSlots([emptySlot(), emptySlot()]); }}>Cancel</Button>
                    </div>
                </li>
            );
        }
        const links = linkable(p);
        const needsPartner = doubles && !p.player2_name;
        return (
            <li key={p.id} className="space-y-1.5 px-3 py-2.5" data-testid="entry-row">
                <div className="flex flex-wrap items-center gap-2">
                    {index !== undefined && <span className="w-5 text-right text-xs text-muted-foreground">{index + 1}</span>}
                    <span className="min-w-[8rem] flex-1 text-sm font-medium leading-snug">
                        {pairLabel(p)}
                        {needsPartner && <span className="ml-2 text-xs font-normal text-yellow-800">needs a partner</span>}
                    </span>
                    {p.status === 'confirmed' && (
                        <label className="inline-flex items-center gap-1 text-xs">
                            <input type="checkbox" checked={!!p.paid} disabled={busy} onChange={e => patch(p, { paid: e.target.checked }, e.target.checked ? 'Marked as paid' : 'Marked as not paid')} /> Paid
                        </label>
                    )}
                    {(p.status === 'pending' || p.status === 'waitlist') && (
                        <>
                            {!needsPartner && !drawn && <Button size="sm" disabled={busy} onClick={() => patch(p, { status: 'confirmed' }, 'Entry confirmed')}><Check className="mr-1 h-4 w-4" /> Confirm</Button>}
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => patch(p, { status: 'declined' }, 'Entry declined')}>Decline</Button>
                        </>
                    )}
                    {(p.status === 'withdrawn' || p.status === 'declined') && (
                        <>
                            <StatusPill status={p.status} />
                            {!drawn && !needsPartner && <Button size="sm" variant="ghost" disabled={busy} onClick={() => patch(p, { status: 'confirmed' }, 'Entry confirmed')}>Bring back</Button>}
                        </>
                    )}
                    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Edit ${pairLabel(p)}`} onClick={() => startEdit(p)}><Pencil className="h-4 w-4" /></Button>
                    {p.status === 'confirmed' && (
                        <Button
                            size="icon" variant="ghost" className="h-8 w-8" aria-label={`Withdraw ${pairLabel(p)}`} disabled={busy}
                            onClick={() => {
                                const msg = inDraw.has(p.id) ? `Withdraw ${pairLabel(p)}? Their remaining matches become walkovers for the opponents.` : `Withdraw ${pairLabel(p)}?`;
                                if (window.confirm(msg)) patch(p, { status: 'withdrawn' }, 'Entry withdrawn');
                            }}
                        >
                            <X className="h-4 w-4 text-gray-400" />
                        </Button>
                    )}
                </div>
                {(c?.phone || c?.email || c?.note) && (
                    <p className="break-words text-xs text-muted-foreground">
                        {c.phone && <a className="underline" href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}>{c.phone}</a>}
                        {c.phone && c.email && ' · '}
                        {c.email && <a className="underline" href={`mailto:${c.email}`}>{c.email}</a>}
                        {c.note && <span>{(c.phone || c.email) && ' · '}“{c.note}”</span>}
                    </p>
                )}
                {links.some(Boolean) && p.status !== 'withdrawn' && p.status !== 'declined' && (
                    <button
                        type="button" className="text-left text-xs font-medium text-[#132d24] underline" disabled={busy}
                        onClick={() => {
                            const slot = (x: (typeof links)[number], id: number | null, name: string | null): Slot => (x ? { playerId: String(x.player_id), guestName: '' } : id ? { playerId: String(id), guestName: '' } : { playerId: '', guestName: name ?? '' });
                            savePair(p, [slot(links[0], p.player1_id, p.player1_name), slot(links[1], p.player2_id, p.player2_name)]);
                        }}
                    >
                        Same name as team player {links.filter(Boolean).map(x => x!.full_name).join(' and ')}: connect, so results count for Elo
                    </button>
                )}
                {needsPartner && single.length > 1 && (
                    <select
                        aria-label={`Partner for ${p.player1_name}`} className="h-9 rounded-md border border-input bg-background px-2 text-sm" value="" disabled={busy}
                        onChange={e => e.target.value && run(actions.mergeEntries.mutateAsync({ pairId: p.id, otherId: Number(e.target.value) }), 'Pair made and confirmed')}
                    >
                        <option value="">Pair with…</option>
                        {single.filter(x => x.id !== p.id).map(x => <option key={x.id} value={x.id}>{x.player1_name}</option>)}
                    </select>
                )}
            </li>
        );
    };
    const section = (title: string, list: TournamentPair[], numbered = false) => list.length > 0 && (
        <div>
            <p className="mb-1 text-sm font-medium">{title} ({list.length})</p>
            <ul className="divide-y rounded-xl border bg-white">{list.map((p, i) => row(p, numbered ? i : undefined))}</ul>
        </div>
    );

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
                <p className={cn('flex-1 text-sm', over ? 'text-yellow-800' : 'text-muted-foreground')}>
                    {confirmed.length}{event.max_entries ? ` of ${event.max_entries}` : ''} confirmed · {confirmed.filter(p => p.paid).length} paid{over ? ' · over the limit' : ''}
                </p>
                {pairs.length > 0 && <Button size="sm" variant="ghost" onClick={exportCsv}><Download className="mr-1 h-4 w-4" /> Excel (CSV)</Button>}
                {!drawn && <Button size="sm" variant="outline" onClick={() => { setAdding(v => !v); setEditing(null); setSlots([emptySlot(), emptySlot()]); setError(null); }}><Plus className="mr-1 h-4 w-4" /> Add {doubles ? 'pair' : 'player'}</Button>}
            </div>
            {adding && !drawn && (
                <div className="space-y-2 rounded-xl border bg-white p-3" data-testid="add-entry">
                    <div className={cn('grid gap-2', doubles && 'sm:grid-cols-2')}>
                        <PlayerSlot slot={slots[0]} players={players} taken={taken} onChange={x => setSlots(s => [{ ...s[0], ...x }, s[1]])} />
                        {doubles && <PlayerSlot slot={slots[1]} players={players} taken={taken} onChange={x => setSlots(s => [s[0], { ...s[1], ...x }])} placeholder="Select partner…" />}
                    </div>
                    <div className="flex gap-2">
                        <Button size="sm" onClick={add} disabled={!slotFilled(slots[0]) || actions.addEntry.isPending}>{actions.addEntry.isPending ? 'Adding…' : 'Add'}</Button>
                        <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>Done</Button>
                    </div>
                </div>
            )}
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            {pairs.length === 0 && !adding && <p className="rounded-xl border bg-white p-6 text-center text-sm text-muted-foreground">No entries yet. Open registration, or add them yourself.</p>}
            {section('Waiting for you', by('pending'))}
            {section('Confirmed', confirmed, true)}
            {section('Waiting list', by('waitlist'), true)}
            {section('Withdrawn or declined', [...by('withdrawn'), ...by('declined')])}
            {drawn && <p className="text-xs text-muted-foreground">The draw is made. To add entries, remove it on the Events tab (only before the first match).</p>}
        </div>
    );
}
