/** Import a hand-written schedule from text. Pure functions only (no database access). */
import { tr } from '../i18n';
import { ScheduledGame } from './schedule';

export interface ImportedSchedule {
    /** Pairs in order of first appearance (seed = index + 1) */
    pairs: string[][];
    games: ScheduledGame[];
    warnings: string[];
}

const normalizeName = (s: string) => s.trim().replace(/\s+/g, ' ');
const pairKey = (names: string[]) => names.map(n => normalizeName(n).toLowerCase()).sort().join(' & ');

/**
 * Reads a schedule written like:
 *
 *   VÒNG 1 — Cặp 5 nghỉ          (or "Round 1")
 *   - Trận 1 | 7:05               (or "Match 1 | 7:05 | Court 2")
 *     Kien Doan & Mike Bui — Nam Vien & Duy Hoang
 *
 * The two sides may be split by "—", "–", " - " or "vs"; partners by "&",
 * "/" or "+". Lines such as "Tỷ số: ____" are ignored.
 */
export function parseScheduleText(text: string): ImportedSchedule {
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const pairs: string[][] = [];
    const seedByKey = new Map<string, number>();
    const games: ScheduledGame[] = [];
    const warnings: string[] = [];
    let round = 0;
    let pending: { matchNo: number | null; time: string; court: string } | null = null;

    const seedFor = (side: string): number => {
        const names = side.split(/\s*(?:&|\/|\+|,| and | và )\s*/i).map(normalizeName).filter(Boolean);
        const key = pairKey(names);
        if (!seedByKey.has(key)) {
            pairs.push(names);
            seedByKey.set(key, pairs.length);
        }
        return seedByKey.get(key)!;
    };

    for (const raw of lines) {
        const line = raw.replace(/^[-*•]\s*/, '');
        const roundMatch = line.match(/^(?:vòng|vong|round|r)\s*(\d+)/i);
        if (roundMatch) {
            round = parseInt(roundMatch[1], 10);
            pending = null;
            continue;
        }
        const matchHeader = line.match(/^(?:trận|tran|match|game|m)\s*(\d+)(.*)$/i);
        if (matchHeader) {
            const rest = matchHeader[2];
            const time = rest.match(/(\d{1,2})[:h.](\d{2})/);
            const court = rest.match(/(?:sân|san|court)\s*(\w+)/i);
            pending = {
                matchNo: parseInt(matchHeader[1], 10),
                time: time ? `${time[1].padStart(2, '0')}:${time[2]}` : '',
                court: court ? court[1] : '',
            };
            continue;
        }
        if (/^(?:tỷ số|ty so|score|kết quả)/i.test(line)) continue;
        const sides = line.split(/\s+(?:—|–|-|vs\.?|v)\s+/i);
        if (sides.length === 2 && sides[0] && sides[1]) {
            const seedA = seedFor(sides[0]);
            const seedB = seedFor(sides[1]);
            games.push({
                round: round || 1,
                matchNo: pending?.matchNo ?? games.length + 1,
                seedA,
                seedB,
                time: pending?.time ?? '',
                court: pending?.court ?? '',
            });
            pending = null;
        }
    }

    games.sort((a, b) => a.matchNo - b.matchNo);
    games.forEach((g, i) => {
        if (g.matchNo !== i + 1) warnings.push(tr('Match numbers were renumbered (found {matchNo} at position {x}).', { matchNo: g.matchNo, x: i + 1 }));
        g.matchNo = i + 1;
    });
    const sizes = new Set(pairs.map(p => p.length));
    if (sizes.size > 1) warnings.push(tr('Some sides have a different number of players.'));
    if (games.length === 0) warnings.push(tr('No matches found. Each match needs a line like "Name A & Name B — Name C & Name D".'));
    return { pairs, games, warnings: [...new Set(warnings)].slice(0, 3) };
}
