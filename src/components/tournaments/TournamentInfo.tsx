import { tr } from '@/lib/i18n';
import { ChangeEvent, Fragment, ReactNode, useRef, useState } from 'react';
import { Award, ImagePlus, Loader2, Phone, ScrollText, Trash2, Users, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { assetUrl, uploadPoster } from '@/lib/db';
import { cn } from '@/lib/utils';
import type { Tournament, TournamentInfoInput } from '@/services/tournamentService';

export const EMPTY_INFO: TournamentInfoInput = { poster_url: null, rules: null, prizes: null, organizer: null, contact: null };

export function infoOf(t: Partial<Tournament>): TournamentInfoInput {
    return {
        poster_url: t.poster_url ?? null,
        rules: t.rules ?? null,
        prizes: t.prizes ?? null,
        organizer: t.organizer ?? null,
        contact: t.contact ?? null,
    };
}

export function hasInfo(t: Partial<Tournament>): boolean {
    return Boolean(t.poster_url || t.rules || t.prizes || t.organizer || t.contact);
}

// ---------------------------------------------------------------------
// Plain-text formatting: blank line = new paragraph, "- " or "1." = list,
// "# " = heading, **bold**, and web links become clickable. Rendered as
// React elements (never as HTML), so typed text cannot inject markup.
// ---------------------------------------------------------------------
const URL_RE = /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;

function inline(text: string): ReactNode[] {
    const out: ReactNode[] = [];
    text.split(/(\*\*[^*]+\*\*)/g).forEach((part, i) => {
        if (/^\*\*[^*]+\*\*$/.test(part)) {
            out.push(<strong key={`b${i}`}>{part.slice(2, -2)}</strong>);
            return;
        }
        part.split(URL_RE).forEach((piece, j) => {
            if (j % 2 === 1) {
                out.push(
                    <a key={`u${i}-${j}`} href={piece} target="_blank" rel="noreferrer noopener" className="underline break-all">
                        {piece}
                    </a>
                );
            } else if (piece) {
                out.push(<Fragment key={`t${i}-${j}`}>{piece}</Fragment>);
            }
        });
    });
    return out;
}

export function FormattedText({ text, className }: { text: string; className?: string }) {
    const blocks: ReactNode[] = [];
    let list: { ordered: boolean; items: string[] } | null = null;
    let para: string[] = [];

    const flushPara = () => {
        if (para.length) {
            blocks.push(
                <p key={blocks.length}>
                    {para.map((line, i) => (
                        <Fragment key={i}>
                            {i > 0 && <br />}
                            {inline(line)}
                        </Fragment>
                    ))}
                </p>
            );
            para = [];
        }
    };
    const flushList = () => {
        if (list) {
            const items = list.items.map((it, i) => <li key={i}>{inline(it)}</li>);
            blocks.push(
                list.ordered
                    ? <ol key={blocks.length} className="list-decimal pl-5 space-y-1">{items}</ol>
                    : <ul key={blocks.length} className="list-disc pl-5 space-y-1">{items}</ul>
            );
            list = null;
        }
    };

    for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
        const line = raw.trimEnd();
        const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
        const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
        const heading = line.match(/^\s*#{1,3}\s+(.*)$/);
        if (!line.trim()) {
            flushPara();
            flushList();
        } else if (heading) {
            flushPara();
            flushList();
            blocks.push(<h4 key={blocks.length} className="font-semibold text-[#132d24] pt-1">{inline(heading[1])}</h4>);
        } else if (bullet || numbered) {
            flushPara();
            const ordered = Boolean(numbered);
            if (list && list.ordered !== ordered) flushList();
            if (!list) list = { ordered, items: [] };
            list.items.push((bullet ?? numbered)![1]);
        } else {
            flushList();
            para.push(line);
        }
    }
    flushPara();
    flushList();
    return <div className={cn('space-y-2 text-sm leading-relaxed break-words', className)}>{blocks}</div>;
}

// ---------------------------------------------------------------------
// Poster
// ---------------------------------------------------------------------

/** Shows the whole poster (any shape) and opens it full size on tap. */
export function PosterImage({ url, alt, className }: { url: string; alt: string; className?: string }) {
    const [open, setOpen] = useState(false);
    const src = assetUrl(url)!;
    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
                className={cn('block w-full overflow-hidden rounded-xl bg-[#132d24] print:hidden', className)}
                aria-label={tr('Open poster full size')}
            >
                <img src={src} alt={alt} className="mx-auto max-h-[70vh] w-auto max-w-full object-contain" loading="lazy" data-testid="tournament-poster" />
            </button>
            {/* Printed page: just the poster, smaller */}
            <img src={src} alt="" className="hidden print:block mx-auto max-h-[40vh] object-contain" />
            {open && (
                <div
                    role="dialog"
                    aria-label={tr('Poster')}
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-3"
                    onClick={() => setOpen(false)}
                >
                    <button type="button" className="absolute right-3 top-[calc(0.75rem+env(safe-area-inset-top))] rounded-full bg-white/15 p-2 text-white" aria-label={tr('Close')}>
                        <X className="h-5 w-5" />
                    </button>
                    <img src={src} alt={alt} className="max-h-full max-w-full object-contain" />
                </div>
            )}
        </>
    );
}

export function PosterUploader({
    teamId,
    value,
    onChange,
}: {
    teamId: string;
    value: string | null;
    onChange: (url: string | null) => void;
}) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const pick = async (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        setError(null);
        setBusy(true);
        try {
            onChange(await uploadPoster(teamId, file));
        } catch (err: any) {
            setError(err?.message || tr('Failed to upload poster'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="space-y-2">
            {value ? (
                <div className="relative overflow-hidden rounded-lg border bg-[#132d24]">
                    <img src={assetUrl(value)!} alt={tr('Poster preview')} className="mx-auto max-h-72 object-contain" />
                </div>
            ) : (
                <button
                    type="button"
                    onClick={() => inputRef.current?.click()}
                    disabled={busy}
                    className="flex w-full flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-gray-300 bg-gray-50 px-4 py-8 text-sm text-muted-foreground hover:border-[#a3cf08] hover:bg-[#a3cf08]/5"
                >
                    {busy ? <Loader2 className="h-6 w-6 animate-spin" /> : <ImagePlus className="h-6 w-6" />}
                    <span className="font-medium text-gray-700">{busy ? tr('Uploading…') : tr('Add a poster')}</span>
                    <span className="text-xs">{tr('JPG, PNG or WebP, up to 5MB. Big photos are shrunk automatically.')}</span>
                </button>
            )}
            <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={pick} data-testid="poster-input" />
            {value && (
                <div className="flex gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => inputRef.current?.click()} disabled={busy}>
                        {busy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <ImagePlus className="h-4 w-4 mr-1" />} {tr('Replace')}
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)} disabled={busy}>
                        <Trash2 className="h-4 w-4 mr-1" /> {tr('Remove')}
                    </Button>
                </div>
            )}
            {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
    );
}

// ---------------------------------------------------------------------
// Editor fields (used on the new-tournament page and the Info tab)
// ---------------------------------------------------------------------
const textareaClass = 'w-full rounded-md border border-input bg-background p-3 text-sm';

export function TournamentInfoFields({
    teamId,
    value,
    onChange,
}: {
    teamId: string;
    value: TournamentInfoInput;
    onChange: (next: TournamentInfoInput) => void;
}) {
    const set = (key: keyof TournamentInfoInput) => (v: string | null) => onChange({ ...value, [key]: v });
    return (
        <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1 md:col-span-2">
                <label className="text-sm font-medium">{tr('Poster')}</label>
                <PosterUploader teamId={teamId} value={value.poster_url} onChange={set('poster_url')} />
            </div>
            <div className="space-y-1 md:col-span-2">
                <label className="text-sm font-medium" htmlFor="t-rules">{tr('Rules / format')}</label>
                <textarea
                    id="t-rules"
                    className={cn(textareaClass, 'min-h-[160px]')}
                    maxLength={20000}
                    placeholder={tr('# Format\n- Round robin, every pair plays every pair\n- 1 set to 6, tiebreak at 6-6, no-ad\n\n# Rules\n1. Check in 15 minutes before your first match\n2. Bring a new can of balls')}
                    value={value.rules ?? ''}
                    onChange={e => set('rules')(e.target.value || null)}
                />
                <p className="text-xs text-muted-foreground">{tr('Start a line with "- " for a bullet, "1." for a numbered list, "# " for a heading. Links become clickable.')}</p>
            </div>
            <div className="space-y-1 md:col-span-2">
                <label className="text-sm font-medium" htmlFor="t-prizes">{tr('Prizes')}</label>
                <textarea
                    id="t-prizes"
                    className={cn(textareaClass, 'min-h-[72px]')}
                    maxLength={2000}
                    placeholder={tr('- Champion: cup + 2,000,000đ\n- Runner-up: medals')}
                    value={value.prizes ?? ''}
                    onChange={e => set('prizes')(e.target.value || null)}
                />
            </div>
            <div className="space-y-1">
                <label className="text-sm font-medium" htmlFor="t-organizer">{tr('Organiser')}</label>
                <Input id="t-organizer" maxLength={200} placeholder={tr('Club or person')} value={value.organizer ?? ''} onChange={e => set('organizer')(e.target.value || null)} />
            </div>
            <div className="space-y-1">
                <label className="text-sm font-medium" htmlFor="t-contact">{tr('Contact / registration')}</label>
                <Input id="t-contact" maxLength={500} placeholder={tr('Phone, Zalo or a sign-up link')} value={value.contact ?? ''} onChange={e => set('contact')(e.target.value || null)} />
            </div>
        </div>
    );
}

/** Trims every text field and turns empty ones into null before saving. */
export function cleanInfo(info: TournamentInfoInput): TournamentInfoInput {
    const clean = (s: string | null) => (s && s.trim() ? s.trim() : null);
    return {
        poster_url: info.poster_url,
        rules: clean(info.rules),
        prizes: clean(info.prizes),
        organizer: clean(info.organizer),
        contact: clean(info.contact),
    };
}

// ---------------------------------------------------------------------
// Read-only view
// ---------------------------------------------------------------------
function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
    return (
        <section className="rounded-xl border bg-white p-4 break-inside-avoid">
            <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-[#132d24]">
                {icon}
                {title}
            </h3>
            {children}
        </section>
    );
}

export function TournamentInfoView({ tournament, showPoster = true }: { tournament: Tournament; showPoster?: boolean }) {
    const t = tournament;
    return (
        <div className="space-y-4" data-testid="tournament-info">
            {showPoster && t.poster_url && <PosterImage url={t.poster_url} alt={tr('Poster: {name}', { name: t.name })} />}
            {t.rules && (
                <Section icon={<ScrollText className="h-4 w-4" />} title={tr('Rules & format')}>
                    <FormattedText text={t.rules} />
                </Section>
            )}
            {t.prizes && (
                <Section icon={<Award className="h-4 w-4" />} title={tr('Prizes')}>
                    <FormattedText text={t.prizes} />
                </Section>
            )}
            {(t.organizer || t.contact) && (
                <div className="grid gap-4 sm:grid-cols-2">
                    {t.organizer && (
                        <Section icon={<Users className="h-4 w-4" />} title={tr('Organiser')}>
                            <FormattedText text={t.organizer} />
                        </Section>
                    )}
                    {t.contact && (
                        <Section icon={<Phone className="h-4 w-4" />} title={tr('Contact / registration')}>
                            <FormattedText text={t.contact} />
                        </Section>
                    )}
                </div>
            )}
        </div>
    );
}
