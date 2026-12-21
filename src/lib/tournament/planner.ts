/**
 * Puts the matches of all events on courts and times: nobody plays two matches
 * at once, a bracket match waits for the ones that feed it, and people who
 * waited longest go first. Pure functions only (no database access).
 */

export interface PlanMatch {
    id: number;
    minutes: number;
    /** Order inside the event (1 = first round) */
    round: number;
    /** Matches that must end first */
    deps: number[];
    /** Everyone in the match, by a key that is the same across events */
    people: string[];
}

export interface PlanOptions {
    /** Days in order, "YYYY-MM-DD" */
    days: string[];
    /** "HH:MM" of the first match each day */
    start: string;
    /** No match starts after this ("HH:MM"), '' = no limit */
    end: string;
    courts: number;
    /** Minutes between two matches of the same person */
    rest: number;
}

export interface PlannedMatch {
    id: number;
    date: string;
    time: string;
    court: string;
}

export interface Plan {
    items: PlannedMatch[];
    /** Matches that start after the end of the last day */
    late: number;
}

const DAY = 24 * 60;
const toMinutes = (t: string) => {
    const m = t.match(/^(\d{1,2}):(\d{2})/);
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const toTime = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

export function planSchedule(matches: PlanMatch[], opts: PlanOptions): Plan {
    const start = toMinutes(opts.start) ?? 8 * 60;
    const endRaw = toMinutes(opts.end);
    const end = endRaw !== null && endRaw >= start ? endRaw : DAY - 1;
    const days = opts.days.length ? opts.days : [''];
    const courts = Math.max(1, opts.courts);
    const rest = Math.max(0, opts.rest);
    const ids = new Set(matches.map(m => m.id));

    // Work in minutes since the first midnight; one "day" is 24 h.
    const lastDay = days.length - 1;
    /** Moves a time to the next moment play is allowed. */
    const open = (t: number): number => {
        const day = Math.floor(t / DAY);
        if (day > lastDay) return t;
        const inDay = t - day * DAY;
        if (inDay < start) return day * DAY + start;
        if (inDay > end && day < lastDay) return (day + 1) * DAY + start;
        return t;
    };

    const courtFree = Array<number>(courts).fill(open(0));
    const endOf = new Map<number, number>();
    const personFree = new Map<string, number>();
    const lastPlayed = new Map<string, number>();
    const maxRound = Math.max(1, ...matches.map(m => m.round));
    const left = new Map(matches.map(m => [m.id, m]));
    const items: PlannedMatch[] = [];
    let late = 0;

    while (left.size) {
        let court = 0;
        for (let c = 1; c < courts; c++) if (courtFree[c] < courtFree[court]) court = c;
        const now = courtFree[court];

        let best: PlanMatch | null = null;
        let bestScore: number[] = [];
        let soonest = Infinity;
        for (const m of left.values()) {
            const deps = m.deps.filter(d => ids.has(d));
            if (deps.some(d => !endOf.has(d))) continue;
            // The people of a bracket match come from the matches before it, so they need their rest too.
            const ready = open(Math.max(now, ...deps.map(d => endOf.get(d)! + rest), ...m.people.map(p => personFree.get(p) ?? 0)));
            if (ready > now) {
                soonest = Math.min(soonest, ready);
                continue;
            }
            const waited = m.people.length ? Math.max(...m.people.map(p => lastPlayed.get(p) ?? -1)) : -1;
            const score = [m.round / maxRound, waited, m.id];
            if (!best || score[0] < bestScore[0] || (score[0] === bestScore[0] && (score[1] < bestScore[1] || (score[1] === bestScore[1] && score[2] < bestScore[2])))) {
                best = m;
                bestScore = score;
            }
        }
        if (!best) {
            if (soonest === Infinity) break; // matches that wait for each other: cannot happen in a valid draw
            courtFree[court] = soonest;
            continue;
        }
        left.delete(best.id);
        const day = Math.min(lastDay, Math.floor(now / DAY));
        const inDay = now - day * DAY;
        if (inDay > end) late++;
        items.push({ id: best.id, date: days[day], time: toTime(Math.min(inDay, DAY - 1)), court: String(court + 1) });
        const done = now + best.minutes;
        endOf.set(best.id, done);
        for (const p of best.people) {
            personFree.set(p, done + rest);
            lastPlayed.set(p, done);
        }
        courtFree[court] = open(done);
    }
    return { items, late };
}

/** "YYYY-MM-DD" for every day from first to last (at most 31). */
export function daysBetween(first: string, last: string | null | undefined): string[] {
    const out = [first];
    const [y, m, d] = first.split('-').map(Number);
    for (let i = 1; last && out[out.length - 1] < last && i < 31; i++) {
        out.push(new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10));
    }
    return out;
}
