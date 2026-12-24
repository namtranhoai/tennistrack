import { tr } from '@/lib/i18n';
import type { Dispatch, SetStateAction } from 'react';
import { ArrowDown, ArrowUp, Plus, Shuffle, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { addMinutes, assignSlots, generateSchedule, ScheduleIssue, ScheduledGame } from '@/lib/tournament';
import { cn } from '@/lib/utils';

const selectClass = 'flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm';

interface ScheduleEditorProps {
    games: ScheduledGame[];
    setGames: Dispatch<SetStateAction<ScheduledGame[]>>;
    pairCount: number;
    pairName: (seed: number) => string;
    issues: ScheduleIssue[];
    courts: number;
    startTime: string;
    slotMinutes: number;
}

/** Schedule card of the new-tournament page: generate, edit and reorder matches. */
export default function ScheduleEditor({ games, setGames, pairCount, pairName, issues, courts, startTime, slotMinutes }: ScheduleEditorProps) {
    const seeds = Array.from({ length: pairCount }, (_, i) => i + 1);

    const handleGenerate = () => {
        if (games.length > 0 && !window.confirm(tr('Replace the current schedule with a new round robin?'))) return;
        setGames(generateSchedule(pairCount, { courts, startTime, slotMinutes }));
    };

    const updateGame = (index: number, patch: Partial<ScheduledGame>) =>
        setGames(prev => prev.map((g, i) => (i === index ? { ...g, ...patch } : g)));

    const moveGame = (index: number, dir: -1 | 1) =>
        setGames(prev => {
            const j = index + dir;
            if (j < 0 || j >= prev.length) return prev;
            const next = prev.slice();
            [next[index], next[j]] = [next[j], next[index]];
            return next.map((g, i) => ({ ...g, matchNo: i + 1 }));
        });

    const removeGame = (index: number) =>
        setGames(prev => prev.filter((_, i) => i !== index).map((g, i) => ({ ...g, matchNo: i + 1 })));

    const addGame = () =>
        setGames(prev => {
            const last = prev[prev.length - 1];
            return [
                ...prev,
                {
                    round: last?.round ?? 1,
                    matchNo: prev.length + 1,
                    seedA: 0,
                    seedB: 0,
                    time: last?.time ? addMinutes(last.time, slotMinutes) : startTime,
                    court: last?.court ?? '',
                },
            ];
        });

    const fillTimes = () =>
        setGames(prev => {
            const slots = assignSlots(prev, courts);
            return prev.map((g, i) => ({
                ...g,
                time: startTime ? addMinutes(startTime, slots[i] * slotMinutes) : g.time,
                court: courts > 1 ? String(slots.slice(0, i).filter(s => s === slots[i]).length + 1) : g.court,
            }));
        });

    return (
                <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
                <CardTitle className="text-lg">{tr('Schedule ({n} matches)', { n: games.length })}</CardTitle>
                <div className="flex flex-wrap gap-2">
                    {games.length > 0 && (
                        <Button variant="outline" size="sm" onClick={fillTimes}>{tr('Fill times from first match')}</Button>
                    )}
                    <Button size="sm" onClick={handleGenerate} disabled={pairCount < 2}>
                        <Shuffle className="h-4 w-4 mr-1" /> {tr('Generate round robin')}
                    </Button>
                </div>
            </CardHeader>
            <CardContent className="space-y-3">
                {games.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                        {tr('Generate builds {x}{x2}, ordered so pairs rarely play twice in a row. You can edit everything afterwards.', { x: pairCount >= 2 ? tr('{x} matches in {x2} rounds', { x: (pairCount * (pairCount - 1)) / 2, x2: pairCount % 2 ? pairCount : pairCount - 1 }) : tr('the rounds'), x2: pairCount % 2 ? tr(', with one pair resting each round') : '' })}
                    </p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead className="text-xs text-muted-foreground">
                                <tr>
                                    <th className="px-1 py-1 text-left">#</th>
                                    <th className="px-1 py-1 text-left">{tr('Round')}</th>
                                    <th className="px-1 py-1 text-left">{tr('Time')}</th>
                                    <th className="px-1 py-1 text-left">{tr('Court')}</th>
                                    <th className="px-1 py-1 text-left">{tr('Side A')}</th>
                                    <th className="px-1 py-1 text-left">{tr('Side B')}</th>
                                    <th />
                                </tr>
                            </thead>
                            <tbody>
                                {games.map((g, i) => (
                                    <tr key={i} className="border-t">
                                        <td className="px-1 py-1 font-medium">{i + 1}</td>
                                        <td className="px-1 py-1 w-16">
                                            <Input type="number" min={1} className="h-8 w-14" value={g.round} onChange={e => updateGame(i, { round: Math.max(1, parseInt(e.target.value, 10) || 1) })} />
                                        </td>
                                        <td className="px-1 py-1 w-28">
                                            <Input type="time" className="h-8" value={g.time} onChange={e => updateGame(i, { time: e.target.value })} />
                                        </td>
                                        <td className="px-1 py-1 w-16">
                                            <Input className="h-8 w-14" value={g.court} onChange={e => updateGame(i, { court: e.target.value })} />
                                        </td>
                                        {(['seedA', 'seedB'] as const).map(key => (
                                            <td key={key} className="px-1 py-1 min-w-[160px]">
                                                <select className={cn(selectClass, 'h-8')} value={g[key]} onChange={e => updateGame(i, { [key]: parseInt(e.target.value, 10) })}>
                                                    <option value={0}>{tr('Choose…')}</option>
                                                    {seeds.map(s => (
                                                        <option key={s} value={s}>#{s} {pairName(s)}</option>
                                                    ))}
                                                </select>
                                            </td>
                                        ))}
                                        <td className="px-1 py-1 whitespace-nowrap">
                                            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => moveGame(i, -1)} title={tr('Earlier')}><ArrowUp className="h-3.5 w-3.5" /></Button>
                                            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => moveGame(i, 1)} title={tr('Later')}><ArrowDown className="h-3.5 w-3.5" /></Button>
                                            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => removeGame(i)} title={tr('Remove')}><Trash2 className="h-3.5 w-3.5 text-gray-400" /></Button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
                <Button variant="outline" size="sm" onClick={addGame}>
                    <Plus className="h-4 w-4 mr-1" /> {tr('Add match')}
                </Button>
                {issues.length > 0 && games.length > 0 && (
                    <ul className="space-y-1 text-sm">
                        {issues.map(issue => (
                            <li key={issue.message} className={issue.level === 'error' ? 'text-red-700' : 'text-yellow-800'}>
                                {issue.level === 'error' ? '✕' : '!'} {issue.message}
                            </li>
                        ))}
                    </ul>
                )}
            </CardContent>
        </Card>
    );
}
