import { dateLocale, tr } from '@/lib/i18n';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CATEGORY_LABEL, describeDraw } from '@/lib/tournament';
import type { EntryStatus, RegisterInput, RegisterResult, Tournament, TournamentBundle, TournamentEvent } from '@/services/tournamentService';
import { cn } from '@/lib/utils';

export const ENTRY_STATUS: Record<EntryStatus, { label: string; tone: string }> = {
    pending: { label: tr('Waiting for approval'), tone: 'bg-yellow-100 text-yellow-900' },
    confirmed: { label: tr('Confirmed'), tone: 'bg-green-100 text-green-800' },
    waitlist: { label: tr('Waiting list'), tone: 'bg-blue-100 text-blue-800' },
    withdrawn: { label: tr('Withdrawn'), tone: 'bg-gray-100 text-gray-700' },
    declined: { label: tr('Not accepted'), tone: 'bg-red-100 text-red-800' },
};

export function StatusPill({ status }: { status: EntryStatus }) {
    const s = ENTRY_STATUS[status];
    return <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-xs font-medium', s.tone)}>{s.label}</span>;
}

/** Whether people can sign up right now (the server checks again). */
export function registrationState(t: Tournament, events: TournamentEvent[]): 'open' | 'closed' | 'ended' {
    if (!t.registration_open) return 'closed';
    if (t.registration_deadline && new Date(t.registration_deadline).getTime() < Date.now()) return 'ended';
    return events.some(e => !e.drawn_at) ? 'open' : 'ended';
}

export function deadlineLabel(iso: string): string {
    return new Date(iso).toLocaleString(dateLocale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** Sign-up form, used on the public page and inside the app (where the person is known). */
export default function RegisterForm({ bundle, onRegister, self }: {
    bundle: TournamentBundle;
    onRegister: (input: RegisterInput) => Promise<RegisterResult>;
    /** Signed-in member: name of their own player, or '' if none is linked. Undefined = visitor. */
    self?: string;
}) {
    const t = bundle.tournament;
    const open = bundle.events.filter(e => !e.drawn_at);
    const inApp = self !== undefined;
    const [eventId, setEventId] = useState<number | null>(open.length === 1 ? open[0].id : null);
    const [name, setName] = useState('');
    const [partner, setPartner] = useState('');
    const [noPartner, setNoPartner] = useState(false);
    const [email, setEmail] = useState('');
    const [phone, setPhone] = useState('');
    const [note, setNote] = useState('');
    const [website, setWebsite] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [done, setDone] = useState<(RegisterResult & { event: TournamentEvent; needsPartner: boolean }) | null>(null);
    const [copied, setCopied] = useState(false);

    const event = open.find(e => e.id === eventId);
    const count = (e: TournamentEvent) => bundle.pairs.filter(p => p.event_id === e.id && p.status === 'confirmed').length;

    const submit = async (ev: React.FormEvent) => {
        ev.preventDefault();
        setError(null);
        if (!event) return setError(tr('Choose an event.'));
        if (!inApp && !email.trim() && !phone.trim()) return setError(tr('Leave a phone number or an email so the organiser can reach you.'));
        setBusy(true);
        try {
            const needsPartner = event.format === 'doubles' && noPartner;
            const r = await onRegister({
                event_id: event.id,
                player1: { name },
                player2: event.format === 'doubles' && !noPartner ? { name: partner } : null,
                email, phone, note, website,
            });
            setDone({ ...r, event, needsPartner });
        } catch (err: any) {
            setError(err?.message || tr('Could not register. Please try again.'));
        } finally {
            setBusy(false);
        }
    };

    if (done) {
        const link = `${window.location.origin}/entry/${done.manage_token}`;
        return (
            <div className="space-y-4 rounded-xl border bg-white p-5" data-testid="register-done">
                <div className="flex items-start gap-3">
                    <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-green-600" />
                    <div className="space-y-1">
                        <p className="text-lg font-semibold">
                            {done.status === 'confirmed' ? tr('You\'re in!') : done.status === 'waitlist' ? tr('You\'re on the waiting list') : tr('Registration received')}
                        </p>
                        <p className="text-sm text-muted-foreground">
                            {done.event.name}.{' '}
                            {done.needsPartner ? tr('The organiser will help you find a partner.')
                                : done.status === 'waitlist' ? tr('The event is full. You move up if a place opens.')
                                : done.status === 'pending' ? tr('The organiser will confirm your place.') : tr('Your place is confirmed.')}
                        </p>
                    </div>
                </div>
                {(done.event.fee || t.registration_info) && done.status !== 'waitlist' && (
                    <div className="rounded-md bg-[#a3cf08]/10 p-3 text-sm">
                        {done.event.fee && <p><strong>{tr('Entry fee:')}</strong> {done.event.fee}</p>}
                        {t.registration_info && <p className="whitespace-pre-line">{t.registration_info}</p>}
                    </div>
                )}
                {!inApp && (
                    <div className="space-y-2 rounded-md border p-3 text-sm">
                        <p><strong>{tr('Keep this private link')}</strong> {tr('to check your status or withdraw{x}.', { x: email.trim() ? tr('. We also try to email it to you') : '' })}</p>
                        <p className="break-all text-xs text-muted-foreground">{link}</p>
                        <div className="flex flex-wrap gap-2">
                            <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true), () => window.prompt(tr('Copy this link:'), link))}>
                                <Copy className="mr-1 h-4 w-4" /> {copied ? tr('Copied') : tr('Copy link')}
                            </Button>
                            <Button size="sm" variant="outline" asChild><Link to={`/entry/${done.manage_token}`}>{tr('Open')}</Link></Button>
                        </div>
                    </div>
                )}
                <Button variant="ghost" size="sm" onClick={() => { setDone(null); setCopied(false); setPartner(''); setNote(''); setEventId(open.length === 1 ? open[0].id : null); }}>
                    {tr('Register for another event')}
                </Button>
            </div>
        );
    }

    return (
        <form onSubmit={submit} className="space-y-5 rounded-xl border bg-white p-4 sm:p-5" data-testid="register-form">
            <fieldset className="space-y-2">
                <legend className="mb-2 text-sm font-semibold">{tr('Event')}</legend>
                {open.map(e => {
                    const n = count(e);
                    const full = e.max_entries != null && n >= e.max_entries;
                    return (
                        <label key={e.id} className={cn('flex cursor-pointer items-start gap-3 rounded-lg border p-3', eventId === e.id && 'border-[#132d24] ring-1 ring-[#132d24]')}>
                            <input type="radio" name="event" className="mt-1" checked={eventId === e.id} onChange={() => setEventId(e.id)} />
                            <span className="min-w-0 flex-1">
                                <span className="block font-medium">{e.name}</span>
                                <span className="block text-xs text-muted-foreground">
                                    {[e.category !== 'open' && !e.name.toLowerCase().includes(CATEGORY_LABEL[e.category].toLowerCase()) && CATEGORY_LABEL[e.category], describeDraw(e.draw_type, e.settings), e.eligibility, e.fee].filter(Boolean).join(' · ')}
                                </span>
                            </span>
                            <span className={cn('shrink-0 text-xs', full ? 'font-medium text-blue-800' : 'text-muted-foreground')}>
                                {full ? tr('Full, waiting list') : e.max_entries ? tr('{x} of {max_entries} left', { x: e.max_entries - n, max_entries: e.max_entries }) : tr('{n} entered', { n })}
                            </span>
                        </label>
                    );
                })}
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-2">
                {self ? (
                    <div className="space-y-1 text-sm">
                        <p className="font-medium">{tr('Player')}</p>
                        <p className="flex h-10 items-center">{self}</p>
                    </div>
                ) : (
                    <label className="block space-y-1">
                        <span className="text-sm font-medium">{tr('Your full name')}</span>
                        <Input required minLength={2} maxLength={80} autoComplete="name" value={name} onChange={e => setName(e.target.value)} />
                    </label>
                )}
                {event?.format === 'doubles' && (
                    <div className="space-y-1">
                        <label className="block space-y-1">
                            <span className="text-sm font-medium">{tr('Partner\'s full name')}</span>
                            <Input required={!noPartner} disabled={noPartner} minLength={2} maxLength={80} value={noPartner ? '' : partner} onChange={e => setPartner(e.target.value)} />
                        </label>
                        <label className="inline-flex items-center gap-2 text-sm">
                            <input type="checkbox" checked={noPartner} onChange={e => setNoPartner(e.target.checked)} /> {tr('I need a partner')}
                        </label>
                    </div>
                )}
            </div>
            {!inApp && (
                <div className="grid gap-4 sm:grid-cols-2">
                    <label className="block space-y-1">
                        <span className="text-sm font-medium">{tr('Phone')}</span>
                        <Input type="tel" autoComplete="tel" maxLength={50} value={phone} onChange={e => setPhone(e.target.value)} />
                    </label>
                    <label className="block space-y-1">
                        <span className="text-sm font-medium">{tr('Email')}</span>
                        <Input type="email" autoComplete="email" maxLength={200} value={email} onChange={e => setEmail(e.target.value)} />
                    </label>
                    <p className="text-xs text-muted-foreground sm:col-span-2">{tr('At least one of the two. Only the organiser sees them; your name is shown in the list of entries.')}</p>
                </div>
            )}
            <label className="block space-y-1">
                <span className="text-sm font-medium">{tr('Note to the organiser')} <span className="font-normal text-muted-foreground">{tr('(optional)')}</span></span>
                <Input maxLength={500} value={note} onChange={e => setNote(e.target.value)} placeholder={tr('Level, times you cannot play…')} />
            </label>
            {/* Bots fill this in; people never see it */}
            <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px] h-px w-px" value={website} onChange={e => setWebsite(e.target.value)} />
            {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
            <Button type="submit" size="lg" className="w-full" disabled={busy || !event}>{busy ? tr('Sending…') : tr('Register')}</Button>
        </form>
    );
}
