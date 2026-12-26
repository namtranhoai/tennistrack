import { dateLocale, tr } from '@/lib/i18n';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronDown, Clock, MapPin, Users, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAnswerSession, useCancelSession, useMarkPresent, type Answer, type ClubSession, type SessionPerson } from '@/hooks/useSessions';
import { usePlayers } from '@/hooks/usePlayers';
import { cn, parseLocalDate } from '@/lib/utils';
import { Attendance } from './Attendance';
import { Rounds } from './Rounds';

function DateBlock({ date }: { date: string }) {
    const d = parseLocalDate(date);
    const part = (options: Intl.DateTimeFormatOptions) => d.toLocaleDateString(dateLocale, options);
    return (
        <div className="grid w-16 shrink-0 place-content-center rounded-lg bg-[#132d24] py-2 text-center text-white">
            <span className="text-xs font-medium text-[#a3cf08]">{part({ weekday: 'short' })}</span>
            <span className="text-2xl font-bold leading-none tabular-nums">{d.getDate()}</span>
            <span className="mt-0.5 text-xs">{part({ month: 'short' })}</span>
        </div>
    );
}

/** The signed-in person's own answer, with buttons to change it. */
function MyAnswer({ session, me }: { session: ClubSession; me: SessionPerson | null }) {
    const answer = useAnswerSession();
    if (session.cancelled) return null;
    const has = (list: SessionPerson[]) => !!me && list.some(p => p.player_id === me.player_id);
    const place = session.waiting.findIndex(p => p.player_id === me?.player_id) + 1;
    const mine: Answer = has(session.going) || place > 0 ? 'going' : has(session.not_going) ? 'not_going' : null;
    const status = place > 0 ? tr('You are number {place} on the waiting list.', { place })
        : mine === 'going' ? tr('You are coming.')
        : mine === 'not_going' ? tr('You are not coming.') : null;

    if (session.started) return <p className="text-sm text-muted-foreground">{[tr('Already started.'), status].filter(Boolean).join(' ')}</p>;
    if (!me) {
        return (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
                {tr('To sign up, first choose which player you are.')} <Link className="font-medium underline" to="/dashboard/me">{tr('My Profile')}</Link>
            </p>
        );
    }
    const full = session.capacity !== null && session.going.length >= session.capacity;
    const button = (status: 'going' | 'not_going', label: string, Icon: typeof Check) => (
        <Button
            type="button"
            variant="outline"
            aria-pressed={mine === status}
            disabled={answer.isPending}
            onClick={() => mine !== status && answer.mutate({ id: session.id, status })}
            className={cn('h-11 flex-1 gap-1.5 sm:flex-none sm:px-6', mine === status && 'border-[#132d24] bg-[#132d24] text-white hover:bg-[#132d24] hover:text-white')}
        >
            <Icon className="h-4 w-4" /> {label}
        </Button>
    );
    return (
        <div className="space-y-2">
            <div className="flex gap-2">
                {button('going', full && mine !== 'going' ? tr('Join waiting list') : tr('Coming'), Check)}
                {button('not_going', tr('Can\'t come'), X)}
            </div>
            {status && <p role="status" className="text-sm font-medium">{status}</p>}
            {answer.isError && <p role="alert" className="text-sm text-red-600">{answer.error.message}</p>}
        </div>
    );
}

/** On the day: people say themselves that they are there. */
function CheckIn({ session, me }: { session: ClubSession; me: SessionPerson | null }) {
    const mark = useMarkPresent();
    if (!me || !session.check_in || session.cancelled) return null;
    const here = session.present.includes(me.player_id);
    const set = (present: boolean) => mark.mutate({ id: session.id, playerIds: [me.player_id], present });
    return (
        <div className="space-y-2">
            {here ? (
                <p role="status" className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 rounded-lg bg-[#a3cf08]/15 px-3 text-sm font-medium">
                    <span className="inline-flex items-center gap-1.5"><Check className="h-4 w-4" /> {tr('You are marked as present.')}</span>
                    <button type="button" disabled={mark.isPending} onClick={() => set(false)} className="min-h-9 font-normal underline underline-offset-4">{tr('Undo')}</button>
                </p>
            ) : (
                <Button type="button" className="h-11 w-full gap-1.5 sm:w-auto sm:px-6" disabled={mark.isPending} onClick={() => set(true)}>
                    <MapPin className="h-4 w-4" /> {tr('I\'m here')}
                </Button>
            )}
            {mark.isError && <p role="alert" className="text-sm text-red-600">{mark.error.message}</p>}
        </div>
    );
}

function People({ title, people, onRemove, disabled }: { title: string; people: SessionPerson[]; onRemove?: (p: SessionPerson) => void; disabled?: boolean }) {
    if (!people.length) return null;
    return (
        <div>
            <p className="text-xs font-medium text-muted-foreground">{title}</p>
            <ol className="mt-1 flex flex-wrap gap-1.5">
                {people.map(p => (
                    <li key={p.player_id} className="inline-flex min-h-8 items-center gap-1 rounded-full bg-gray-100 pl-3 pr-3 text-sm has-[button]:pr-1">
                        {p.name}
                        {onRemove && (
                            <button type="button" disabled={disabled} onClick={() => onRemove(p)} aria-label={tr('Remove {name}', { name: p.name })} className="rounded-full p-1.5 text-gray-500 hover:bg-gray-200">
                                <X className="h-3.5 w-3.5" />
                            </button>
                        )}
                    </li>
                ))}
            </ol>
        </div>
    );
}

/** Admins sign other players up, and cancel this one date. */
function AdminTools({ session }: { session: ClubSession }) {
    const { data: players = [] } = usePlayers();
    const answer = useAnswerSession();
    const cancel = useCancelSession();
    const [reason, setReason] = useState<string | null>(null);
    const signedUp = new Set([...session.going, ...session.waiting].map(p => p.player_id));
    const error = answer.error ?? cancel.error;

    return (
        <div className="space-y-3 border-t pt-3">
            {!session.cancelled && (
                <select
                    aria-label={tr('Add a player')}
                    value=""
                    disabled={answer.isPending}
                    onChange={e => answer.mutate({ id: session.id, status: 'going', playerId: Number(e.target.value) })}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm sm:w-64"
                >
                    <option value="">{tr('Add a player')}…</option>
                    {players.filter(p => !signedUp.has(p.player_id)).map(p => <option key={p.player_id} value={p.player_id}>{p.full_name}</option>)}
                </select>
            )}
            {!session.started && (session.cancelled ? (
                <Button type="button" size="sm" variant="outline" disabled={cancel.isPending} onClick={() => cancel.mutate({ id: session.id, cancelled: false })}>
                    {tr('Hold it after all')}
                </Button>
            ) : reason === null ? (
                <Button type="button" size="sm" variant="ghost" className="text-red-700" onClick={() => setReason('')}>{tr('Cancel this date')}</Button>
            ) : (
                <form
                    className="space-y-2"
                    onSubmit={e => {
                        e.preventDefault();
                        cancel.mutate({ id: session.id, cancelled: true, reason }, { onSuccess: () => setReason(null) });
                    }}
                >
                    <label className="block text-sm font-medium" htmlFor={`reason-${session.id}`}>{tr('Reason (optional, sent to everyone who signed up)')}</label>
                    <input
                        id={`reason-${session.id}`} autoFocus maxLength={300} value={reason} onChange={e => setReason(e.target.value)}
                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                    />
                    <div className="flex gap-2">
                        <Button type="submit" size="sm" variant="destructive" disabled={cancel.isPending}>{tr('Cancel this date')}</Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setReason(null)}>{tr('Back')}</Button>
                    </div>
                </form>
            ))}
            {error && <p role="alert" className="text-sm text-red-600">{error.message}</p>}
        </div>
    );
}

/** `past`: attendance and pairs are behind the button too. */
export function SessionCard({ session: s, me, isAdmin = false, showPeople = true, past = false }: { session: ClubSession; me: SessionPerson | null; isAdmin?: boolean; showPeople?: boolean; past?: boolean }) {
    const [open, setOpen] = useState(false);
    const answer = useAnswerSession();
    const remove = isAdmin && !s.cancelled ? (p: SessionPerson) => answer.mutate({ id: s.id, status: null, playerId: p.player_id }) : undefined;
    const count = past && s.present.length > 0 ? tr('{n} came', { n: s.present.length }) : [
        s.capacity === null ? tr('{n} coming', { n: s.going.length }) : tr('{n} of {capacity} spots taken', { n: s.going.length, capacity: s.capacity }),
        s.waiting.length > 0 && tr('{n} waiting', { n: s.waiting.length }),
    ].filter(Boolean).join(' · ');

    const play = !s.cancelled && (
        <>
            {isAdmin && s.check_in && <Attendance session={s} />}
            <Rounds session={s} me={me} canManage={isAdmin && s.check_in} />
        </>
    );

    return (
        <article aria-label={`${s.title} ${s.session_date}`} className={cn('space-y-3 rounded-xl border bg-white p-4 shadow-sm', s.cancelled && 'bg-gray-50')}>
            <div className="flex gap-3">
                <DateBlock date={s.session_date} />
                <div className="min-w-0 flex-1">
                    <h3 className={cn('font-semibold leading-snug', s.cancelled && 'text-gray-500 line-through')}>{s.title}</h3>
                    <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
                        <span className="inline-flex items-center gap-1 tabular-nums"><Clock className="h-4 w-4" />{s.start_time}–{s.end_time}</span>
                        {s.location && <span className="inline-flex items-center gap-1"><MapPin className="h-4 w-4 shrink-0" />{s.location}</span>}
                    </p>
                    {s.cancelled
                        ? <p className="mt-1 text-sm font-medium text-red-700">{tr('Cancelled')}{s.cancel_reason && `: ${s.cancel_reason}`}</p>
                        : <p className="mt-1 inline-flex items-center gap-1 text-sm"><Users className="h-4 w-4 text-muted-foreground" />{count}</p>}
                </div>
            </div>
            {s.notes && !s.cancelled && <p className="whitespace-pre-line text-sm">{s.notes}</p>}
            {!past && <MyAnswer session={s} me={me} />}
            {!past && <CheckIn session={s} me={me} />}
            {showPeople && (isAdmin || s.going.length + s.not_going.length > 0) && (
                <>
                    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="inline-flex min-h-9 items-center gap-1 text-sm font-medium text-[#132d24]">
                        {past ? tr('Details') : isAdmin ? tr('People and settings') : tr('Who is coming')} <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} />
                    </button>
                    {open && (
                        <div className="space-y-3">
                            <People title={tr('Coming ({n})', { n: s.going.length })} people={s.going} onRemove={remove} disabled={answer.isPending} />
                            <People title={tr('Waiting list ({n})', { n: s.waiting.length })} people={s.waiting} onRemove={remove} disabled={answer.isPending} />
                            <People title={tr('Not coming ({n})', { n: s.not_going.length })} people={s.not_going} />
                            {answer.isError && <p role="alert" className="text-sm text-red-600">{answer.error.message}</p>}
                            {isAdmin && !past && <AdminTools session={s} />}
                            {past && play}
                        </div>
                    )}
                </>
            )}
            {showPeople && !past && play}
        </article>
    );
}
