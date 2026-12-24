import { tr } from '@/lib/i18n';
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
import { cn, fromLocalInput, toLocalInput } from '@/lib/utils';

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

    if (!event) return <p className="rounded-xl border bg-white p-6 text-center text-sm text-muted-foreground">{tr('Add an event first; people enter an event.')}</p>;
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
    if (!confirmed.length && !waitlist.length) return <p className="rounded-xl border bg-white p-6 text-center text-sm text-muted-foreground">{tr('No entries yet.')}</p>;
    return (
        <div className="space-y-4">
            <ol className="divide-y rounded-xl border bg-white text-sm">
                {confirmed.map((p, i) => <li key={p.id} className="flex gap-3 px-4 py-2.5"><span className="w-5 text-right text-muted-foreground">{i + 1}</span><span className="font-medium">{pairLabel(p)}</span></li>)}
            </ol>
            {waitlist.length > 0 && (
                <div>
                    <p className="mb-1 text-sm font-medium">{tr('Waiting list')}</p>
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
                <p className="flex-1 text-sm font-medium">{active.length ? tr('Your entries') : canEdit ? tr('Playing yourself?') : tr('Registration is open')}</p>
                {open && <Button size="sm" variant={canEdit ? 'outline' : 'default'} onClick={() => setShow(v => !v)}><UserPlus className="mr-1 h-4 w-4" /> {show ? tr('Close') : tr('Register me')}</Button>}
            </div>
            {active.map(m => {
                const p = bundle.pairs.find(x => x.id === m.pair_id);
                return (
                    <div key={m.pair_id} className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="min-w-0 flex-1">{bundle.events.find(e => e.id === m.event_id)?.name}: <strong>{p ? pairLabel(p) : ''}</strong></span>
                        <StatusPill status={m.status} />
                        {m.manage_token && <a className="text-xs underline" href={`/entry/${m.manage_token}`}>{tr('Details')}</a>}
                    </div>
                );
            })}
            {show && open && <RegisterForm bundle={bundle} self={me?.full_name ?? ''} onRegister={input => actions.register.mutateAsync(input)} />}
        </div>
    );
}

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
        return <p className="text-sm text-muted-foreground" data-testid="registration-settings">{tr('Registration is closed: every event has its draw.')}</p>;
    }
    return (
        <section className="space-y-4 rounded-xl border bg-white p-4" data-testid="registration-settings">
            <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-[12rem] flex-1">
                    <h3 className="font-semibold">
                        {tr('Registration is {x}', { x: state === 'open' ? tr('open') : tr('closed') })}
                        <span className={cn('ml-2 inline-block h-2.5 w-2.5 rounded-full', state === 'open' ? 'bg-green-500' : 'bg-gray-300')} />
                    </h3>
                    <p className="text-sm text-muted-foreground">
                        {state === 'open'
                            ? tr('People can sign up{x}{x2}.', { x: t.public_token ? tr(' with the public link') : tr(' in the app only. Create a public link for people without an account'), x2: t.registration_deadline ? tr(', until {deadlineLabel}', { deadlineLabel: deadlineLabel(t.registration_deadline) }) : '' })
                            : state === 'ended' ? tr('The deadline has passed.') : tr('You can still add entries yourself.')}
                    </p>
                </div>
                <Button size="sm" variant={t.registration_open ? 'outline' : 'default'} disabled={update.isPending} onClick={() => save({ registration_open: !t.registration_open }, t.registration_open ? tr('Registration closed') : tr('Registration is open'))}>
                    {t.registration_open ? tr('Close registration') : tr('Open registration')}
                </Button>
                <Button size="sm" variant="outline" onClick={onPublicLink}><Link2 className="mr-1 h-4 w-4" /> {t.public_token ? tr('Copy link') : tr('Create public link')}</Button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
                <label className="block space-y-1">
                    <span className="text-sm font-medium">{tr('New sign-ups')}</span>
                    <select
                        className="flex h-10 w-full rounded-md border border-input bg-background px-2 text-sm" value={t.registration_mode ?? 'auto'} disabled={update.isPending}
                        onChange={e => save({ registration_mode: e.target.value as 'auto' | 'manual' }, tr('Saved'))}
                    >
                        <option value="auto">{tr('Confirmed at once, waiting list when full')}</option>
                        <option value="manual">{tr('I approve each one')}</option>
                    </select>
                </label>
                <label className="block space-y-1">
                    <span className="text-sm font-medium">{tr('Deadline')} <span className="font-normal text-muted-foreground">{tr('(optional)')}</span></span>
                    <Input type="datetime-local" value={deadline} onChange={e => setDeadline(e.target.value)} />
                </label>
                <label className="block space-y-1 sm:col-span-2">
                    <span className="text-sm font-medium">{tr('Payment and other instructions')} <span className="font-normal text-muted-foreground">{tr('(shown after someone registers)')}</span></span>
                    <textarea className="min-h-[64px] w-full rounded-md border border-input bg-background p-3 text-sm" maxLength={2000} value={info} onChange={e => setInfo(e.target.value)} placeholder={tr('E-transfer the fee to… with your name')} />
                </label>
            </div>
            {update.error && <p className="text-sm text-red-700">{(update.error as Error).message}</p>}
            {detailsChanged && (
                <Button size="sm" disabled={update.isPending} onClick={() => save({ registration_deadline: fromLocalInput(deadline), registration_info: info.trim() || null }, tr('Registration details saved'))}>
                    {tr('Save details')}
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
        promise.then(() => onDone(message), (e: Error) => setError(e.message || tr('Could not save')));
    };
    const patch = (p: TournamentPair, body: Parameters<typeof actions.patchEntry.mutate>[0]['patch'], message: string) => run(actions.patchEntry.mutateAsync({ pairId: p.id, patch: body }), message);

    const add = () => {
        const person = (s: Slot) => (s.playerId ? { id: Number(s.playerId) } : { name: s.guestName });
        setError(null);
        actions.addEntry.mutateAsync({ event_id: event.id, player1: person(slots[0]), player2: doubles && slotFilled(slots[1]) ? person(slots[1]) : null })
            .then(() => { setSlots([emptySlot(), emptySlot()]); onDone(tr('Entry added')); }, (e: Error) => setError(e.message));
    };

    const startEdit = (p: TournamentPair) => {
        const toSlot = (id: number | null, name: string | null): Slot => (id ? { playerId: String(id), guestName: '' } : { playerId: '', guestName: name || '' });
        setSlots([toSlot(p.player1_id, p.player1_name), toSlot(p.player2_id, p.player2_name)]);
        setAdding(false);
        setEditing(p.id);
        setError(null);
    };
    const savePair = (p: TournamentPair, next: [Slot, Slot]) => {
        if (!slotFilled(next[0]) || (doubles && p.player2_name && !slotFilled(next[1]))) return setError(tr('Fill in every player.'));
        const a = slotToPlayer(next[0], players);
        const b = doubles && slotFilled(next[1]) ? slotToPlayer(next[1], players) : null;
        if (b && ((a.id && a.id === b.id) || a.name.toLowerCase() === b.name.toLowerCase())) return setError(tr('A pair needs two different players.'));
        const others = pairs.filter(x => x.id !== p.id && x.status !== 'withdrawn' && x.status !== 'declined').flatMap(x => [x.player1_id, x.player2_id]);
        if ((a.id && others.includes(a.id)) || (b?.id && others.includes(b.id))) return setError(tr('That player is already in this event.'));
        run(
            updatePair.mutateAsync({ pair: { ...p, player1_id: a.id, player1_name: a.name, player2_id: b?.id ?? null, player2_name: b?.name ?? null }, matches: bundle.matches })
                .then(() => { setEditing(null); setSlots([emptySlot(), emptySlot()]); }),
            tr('Entry saved')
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
        const csv = toCsv([[tr('No.'), tr('Player 1'), tr('Player 2'), tr('Status'), tr('Paid'), tr('Checked in'), tr('Phone'), tr('Email'), tr('Note')], ...rows]);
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
                        {doubles && <PlayerSlot slot={slots[1]} players={players} taken={taken} onChange={x => setSlots(s => [s[0], { ...s[1], ...x }])} placeholder={tr('Select partner…')} />}
                    </div>
                    <p className="text-xs text-muted-foreground">{tr('Also changes the matches of this entry, including results already entered.')}</p>
                    <div className="flex gap-2">
                        <Button size="sm" onClick={() => savePair(p, slots)} disabled={busy}>{tr('Save')}</Button>
                        <Button size="sm" variant="ghost" onClick={() => { setEditing(null); setSlots([emptySlot(), emptySlot()]); }}>{tr('Cancel')}</Button>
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
                        {needsPartner && <span className="ml-2 text-xs font-normal text-yellow-800">{tr('needs a partner')}</span>}
                    </span>
                    {p.status === 'confirmed' && (
                        <label className="inline-flex items-center gap-1 text-xs">
                            <input type="checkbox" checked={!!p.paid} disabled={busy} onChange={e => patch(p, { paid: e.target.checked }, e.target.checked ? tr('Marked as paid') : tr('Marked as not paid'))} /> {tr('Paid')}
                        </label>
                    )}
                    {(p.status === 'pending' || p.status === 'waitlist') && (
                        <>
                            {!needsPartner && !drawn && <Button size="sm" disabled={busy} onClick={() => patch(p, { status: 'confirmed' }, tr('Entry confirmed'))}><Check className="mr-1 h-4 w-4" /> {tr('Confirm')}</Button>}
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => patch(p, { status: 'declined' }, tr('Entry declined'))}>{tr('Decline')}</Button>
                        </>
                    )}
                    {(p.status === 'withdrawn' || p.status === 'declined') && (
                        <>
                            <StatusPill status={p.status} />
                            {!drawn && !needsPartner && <Button size="sm" variant="ghost" disabled={busy} onClick={() => patch(p, { status: 'confirmed' }, tr('Entry confirmed'))}>{tr('Bring back')}</Button>}
                        </>
                    )}
                    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={tr('Edit {pairLabel}', { pairLabel: pairLabel(p) })} onClick={() => startEdit(p)}><Pencil className="h-4 w-4" /></Button>
                    {p.status === 'confirmed' && (
                        <Button
                            size="icon" variant="ghost" className="h-8 w-8" aria-label={tr('Withdraw {pairLabel}', { pairLabel: pairLabel(p) })} disabled={busy}
                            onClick={() => {
                                const msg = inDraw.has(p.id) ? tr('Withdraw {pairLabel}? Their remaining matches become walkovers for the opponents.', { pairLabel: pairLabel(p) }) : tr('Withdraw {pairLabel}?', { pairLabel: pairLabel(p) });
                                if (window.confirm(msg)) patch(p, { status: 'withdrawn' }, tr('Entry withdrawn'));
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
                        {tr('Same name as team player {map}: connect, so results count for Elo', { map: links.filter(Boolean).map(x => x!.full_name).join(tr(' and ')) })}
                    </button>
                )}
                {needsPartner && single.length > 1 && (
                    <select
                        aria-label={tr('Partner for {player1_name}', { player1_name: p.player1_name })} className="h-9 rounded-md border border-input bg-background px-2 text-sm" value="" disabled={busy}
                        onChange={e => e.target.value && run(actions.mergeEntries.mutateAsync({ pairId: p.id, otherId: Number(e.target.value) }), tr('Pair made and confirmed'))}
                    >
                        <option value="">{tr('Pair with…')}</option>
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
                    {tr('{n}{x} confirmed · {n2} paid{x2}', { n: confirmed.length, x: event.max_entries ? tr(' of {max_entries}', { max_entries: event.max_entries }) : '', n2: confirmed.filter(p => p.paid).length, x2: over ? tr(' · over the limit') : '' })}
                </p>
                {pairs.length > 0 && <Button size="sm" variant="ghost" onClick={exportCsv}><Download className="mr-1 h-4 w-4" /> {tr('Excel (CSV)')}</Button>}
                {!drawn && <Button size="sm" variant="outline" onClick={() => { setAdding(v => !v); setEditing(null); setSlots([emptySlot(), emptySlot()]); setError(null); }}><Plus className="mr-1 h-4 w-4" /> {tr('Add {x}', { x: doubles ? tr('pair') : tr('player') })}</Button>}
            </div>
            {adding && !drawn && (
                <div className="space-y-2 rounded-xl border bg-white p-3" data-testid="add-entry">
                    <div className={cn('grid gap-2', doubles && 'sm:grid-cols-2')}>
                        <PlayerSlot slot={slots[0]} players={players} taken={taken} onChange={x => setSlots(s => [{ ...s[0], ...x }, s[1]])} />
                        {doubles && <PlayerSlot slot={slots[1]} players={players} taken={taken} onChange={x => setSlots(s => [s[0], { ...s[1], ...x }])} placeholder={tr('Select partner…')} />}
                    </div>
                    <div className="flex gap-2">
                        <Button size="sm" onClick={add} disabled={!slotFilled(slots[0]) || actions.addEntry.isPending}>{actions.addEntry.isPending ? tr('Adding…') : tr('Add')}</Button>
                        <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>{tr('Done')}</Button>
                    </div>
                </div>
            )}
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            {pairs.length === 0 && !adding && <p className="rounded-xl border bg-white p-6 text-center text-sm text-muted-foreground">{tr('No entries yet. Open registration, or add them yourself.')}</p>}
            {section(tr('Waiting for you'), by('pending'))}
            {section(tr('Confirmed'), confirmed, true)}
            {section(tr('Waiting list'), by('waitlist'), true)}
            {section(tr('Withdrawn or declined'), [...by('withdrawn'), ...by('declined')])}
            {drawn && <p className="text-xs text-muted-foreground">{tr('The draw is made. To add entries, remove it on the Events tab (only before the first match).')}</p>}
        </div>
    );
}
