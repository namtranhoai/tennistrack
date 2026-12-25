import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSaveSeries, type SessionSeries } from '@/hooks/useSessions';
import { toLocalInput } from '@/lib/utils';
import { WEEKDAY_NAMES } from './weekdays';

/** Creates a weekly session, or changes one from its next date on (admins only). */
export function SeriesForm({ series, onDone }: { series?: SessionSeries; onDone: () => void }) {
    const save = useSaveSeries();
    const [form, setForm] = useState({
        title: series?.title ?? '',
        weekday: String(series?.weekday ?? 6),
        start_time: series?.start_time ?? '18:00',
        end_time: series?.end_time ?? '20:00',
        location: series?.location ?? '',
        capacity: series?.capacity ? String(series.capacity) : '',
        notes: series?.notes ?? '',
        starts_on: series?.starts_on ?? toLocalInput(new Date().toISOString()).slice(0, 10),
        ends_on: series?.ends_on ?? '',
    });
    type Field = keyof typeof form;
    const field = (name: Field) => ({
        id: `series-${name}`,
        value: form[name],
        onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm(f => ({ ...f, [name]: e.target.value })),
    });
    const label = (name: Field, text: string, hint?: string) => (
        <label className="text-sm font-medium" htmlFor={`series-${name}`}>{text} {hint && <span className="font-normal text-muted-foreground">{hint}</span>}</label>
    );

    return (
        <form
            aria-label={series ? tr('Change weekly session') : tr('New weekly session')}
            className="space-y-4 rounded-xl border bg-white p-4"
            onSubmit={e => {
                e.preventDefault();
                save.mutate(
                    {
                        id: series?.id,
                        values: {
                            ...form,
                            weekday: Number(form.weekday),
                            capacity: form.capacity ? Number(form.capacity) : null,
                            location: form.location || null,
                            notes: form.notes || null,
                            ends_on: form.ends_on || null,
                        },
                    },
                    { onSuccess: onDone }
                );
            }}
        >
            <h2 className="font-semibold">{series ? tr('Change weekly session') : tr('New weekly session')}</h2>
            {series && <p className="text-sm text-muted-foreground">{tr('Changes apply to every coming date. People who signed up stay signed up and are told about a new day, time or place.')}</p>}
            <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2 space-y-1">
                    {label('title', tr('Name'))}
                    <Input {...field('title')} required maxLength={100} placeholder={tr('Saturday doubles')} />
                </div>
                <div className="col-span-2 space-y-1">
                    {label('weekday', tr('Every'))}
                    <select {...field('weekday')} className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
                        {WEEKDAY_NAMES.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
                    </select>
                </div>
                <div className="space-y-1">
                    {label('start_time', tr('From'))}
                    <Input {...field('start_time')} type="time" required />
                </div>
                <div className="space-y-1">
                    {label('end_time', tr('To'))}
                    <Input {...field('end_time')} type="time" required />
                </div>
                <div className="col-span-2 space-y-1 sm:col-span-1">
                    {label('location', tr('Venue'))}
                    <Input {...field('location')} maxLength={200} placeholder={tr('Club / courts')} />
                </div>
                <div className="col-span-2 space-y-1 sm:col-span-1">
                    {label('capacity', tr('Spots'), tr('(empty = no limit)'))}
                    <Input {...field('capacity')} type="number" inputMode="numeric" min={1} max={1000} />
                </div>
                <div className="space-y-1">
                    {label('starts_on', tr('First date'))}
                    <Input {...field('starts_on')} type="date" required />
                </div>
                <div className="space-y-1">
                    {label('ends_on', tr('Last date'), tr('(optional)'))}
                    <Input {...field('ends_on')} type="date" min={form.starts_on} />
                </div>
                <div className="col-span-2 space-y-1">
                    {label('notes', tr('Notes'))}
                    <textarea {...field('notes')} rows={2} maxLength={1000} className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
                </div>
            </div>
            {save.isError && <p role="alert" className="text-sm text-red-600">{save.error.message}</p>}
            <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={onDone} disabled={save.isPending}>{tr('Cancel')}</Button>
                <Button type="submit" disabled={save.isPending}>{save.isPending ? tr('Saving…') : tr('Save')}</Button>
            </div>
        </form>
    );
}
