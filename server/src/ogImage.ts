// Share pictures (1200x630 PNG) for link previews. No database access here,
// so scripts/render-og.ts can draw them offline.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';

export const SITE_NAME = 'TennisTrack';
export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;
const GREEN = '#132d24';
const GREEN_2 = '#1a3d32';
const LIME = '#a3cf08';

const ASSETS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets');
let assetCache: { fonts: Parameters<typeof satori>[1]['fonts']; logo: string } | null = null;
function assets() {
    if (!assetCache) {
        const font = (file: string) => readFileSync(path.join(ASSETS, 'fonts', file));
        assetCache = {
            fonts: [
                { name: 'Be Vietnam Pro', data: font('BeVietnamPro_400Regular.ttf'), weight: 400, style: 'normal' },
                { name: 'Be Vietnam Pro', data: font('BeVietnamPro_600SemiBold.ttf'), weight: 600, style: 'normal' },
                { name: 'Be Vietnam Pro', data: font('BeVietnamPro_800ExtraBold.ttf'), weight: 800, style: 'normal' },
            ],
            logo: `data:image/png;base64,${readFileSync(path.join(ASSETS, 'logo.png')).toString('base64')}`,
        };
    }
    return assetCache;
}


export interface ShareTournament {
    name: string;
    eventDate: string | null;
    location: string | null;
    format: string;
    status: string;
    pairs: number;
    played: number;
    total: number;
}


export function formatShareDate(date: string | null): string {
    if (!date) return '';
    const [y, m, d] = date.split('-').map(Number);
    if (!y || !m || !d) return date;
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', {
        weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
    });
}

type Phase = 'draw' | 'upcoming' | 'live' | 'final';
export function phase(t: ShareTournament): Phase {
    if (t.total > 0 && t.played >= t.total) return 'final';
    if (t.played > 0 || t.status === 'in_progress') return 'live';
    if (t.total === 0) return 'draw';
    return 'upcoming';
}
const PHASE_LABEL: Record<Phase, string> = {
    draw: 'Draw coming soon',
    upcoming: 'Upcoming',
    live: 'In progress',
    final: 'Final results',
};

export function describeTournament(t: ShareTournament): string {
    const parts = [formatShareDate(t.eventDate), t.location].filter(Boolean).join(' · ');
    const unit = t.format === 'singles' ? 'players' : 'pairs';
    const stats: string[] = [];
    if (t.pairs) stats.push(`${t.pairs} ${unit}`);
    if (t.total) stats.push(`${t.played} of ${t.total} matches played`);
    const p = phase(t);
    const tail = p === 'final'
        ? 'See the final standings and every score.'
        : 'Follow the live schedule, scores and standings.';
    return [parts, stats.join(', '), tail].filter(Boolean).join('. ').replace(/\.\./g, '.');
}

/** Changes whenever the picture would change, so crawlers fetch a fresh one. */
export function imageVersion(t: ShareTournament): string {
    return createHash('sha1')
        .update(JSON.stringify([t.name, t.eventDate, t.location, t.format, t.status, t.pairs, t.played, t.total]))
        .digest('hex')
        .slice(0, 10);
}

// ---------------------------------------------------------------------------
// Images (satori lays out the element tree to SVG, resvg turns it into PNG)

type Node = { type: string; props: Record<string, unknown> } | string | null | false;
function h(type: string, style: Record<string, unknown>, ...children: Node[]): Node {
    const kids = children.filter(c => c !== null && c !== false);
    return { type, props: { style: { display: 'flex', ...style }, children: kids.length === 1 ? kids[0] : kids } };
}
function img(src: string, width: number, height: number, style: Record<string, unknown> = {}): Node {
    return { type: 'img', props: { src, width, height, style } };
}

/** Faint court lines and two lime glows, shared by both designs. */
function backdrop(): Node[] {
    const line = 'rgba(255,255,255,0.07)';
    return [
        h('div', { position: 'absolute', top: -220, right: -160, width: 620, height: 620, borderRadius: 620, backgroundImage: `radial-gradient(circle, rgba(163,207,8,0.30), rgba(163,207,8,0) 70%)` }),
        h('div', { position: 'absolute', bottom: -300, left: -200, width: 640, height: 640, borderRadius: 640, backgroundImage: `radial-gradient(circle, rgba(163,207,8,0.16), rgba(163,207,8,0) 70%)` }),
        h('div', { position: 'absolute', top: 60, right: 60, width: 420, height: 510, border: `4px solid ${line}`, borderRadius: 6 }),
        h('div', { position: 'absolute', top: 60, right: 270, width: 4, height: 510, backgroundColor: line }),
        h('div', { position: 'absolute', top: 240, right: 60, width: 420, height: 4, backgroundColor: line }),
        h('div', { position: 'absolute', top: 390, right: 60, width: 420, height: 4, backgroundColor: line }),
    ];
}

function frame(...children: Node[]): Node {
    return h('div', {
        position: 'relative', width: OG_WIDTH, height: OG_HEIGHT, flexDirection: 'column',
        backgroundColor: GREEN, backgroundImage: `linear-gradient(135deg, ${GREEN} 0%, ${GREEN_2} 55%, ${GREEN} 100%)`,
        fontFamily: 'Be Vietnam Pro', color: 'white', overflow: 'hidden',
    }, ...backdrop(), ...children);
}

function chip(text: string, filled: boolean): Node {
    return h('div', {
        padding: '8px 18px', borderRadius: 999, fontSize: 22, fontWeight: 600, letterSpacing: 1,
        backgroundColor: filled ? LIME : 'rgba(255,255,255,0.12)', color: filled ? GREEN : 'white',
    }, text);
}

async function toPng(tree: Node): Promise<Buffer> {
    const svg = await satori(tree as Parameters<typeof satori>[0], { width: OG_WIDTH, height: OG_HEIGHT, fonts: assets().fonts });
    return new Resvg(svg, { fitTo: { mode: 'width', value: OG_WIDTH } }).render().asPng();
}

export async function renderTournamentImage(t: ShareTournament, host: string): Promise<Buffer> {
    const p = phase(t);
    const pct = t.total ? Math.round((t.played / t.total) * 100) : 0;
    const unit = t.format === 'singles' ? 'players' : 'pairs';
    const when = [formatShareDate(t.eventDate), t.location].filter(Boolean).join('  ·  ');
    const nameSize = t.name.length > 60 ? 54 : t.name.length > 34 ? 64 : 76;

    return toPng(frame(
        h('div', { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, flexDirection: 'column', padding: '48px 64px' },
            h('div', { alignItems: 'center', gap: 16 },
                img(assets().logo, 116, 116),
                h('div', { gap: 12, marginLeft: 8 }, chip('TOURNAMENT', true), chip(PHASE_LABEL[p].toUpperCase(), false)),
            ),
            h('div', { flexDirection: 'column', flexGrow: 1, justifyContent: 'center', maxWidth: 1000 },
                h('div', {
                    fontSize: nameSize, fontWeight: 800, lineHeight: 1.12, display: 'block',
                    lineClamp: 3, overflow: 'hidden',
                }, t.name),
                when ? h('div', { marginTop: 22, fontSize: 32, color: 'rgba(255,255,255,0.82)' }, when) : null,
            ),
            h('div', { flexDirection: 'column', gap: 14 },
                t.total > 0
                    ? h('div', { justifyContent: 'space-between', fontSize: 26, color: 'rgba(255,255,255,0.85)' },
                        h('div', {}, `${t.played} of ${t.total} matches played`),
                        h('div', {}, t.pairs ? `${t.pairs} ${unit}` : ''))
                    : h('div', { fontSize: 26, color: 'rgba(255,255,255,0.85)' }, t.pairs ? `${t.pairs} ${unit} registered` : 'Schedule and results'),
                h('div', { width: '100%', height: 14, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.15)' },
                    h('div', { width: `${Math.max(pct, t.total ? 2 : 0)}%`, height: 14, borderRadius: 14, backgroundColor: LIME })),
                h('div', { justifyContent: 'space-between', fontSize: 22, color: 'rgba(255,255,255,0.6)', marginTop: 4 },
                    h('div', {}, p === 'final' ? 'Final standings · every score' : 'Live schedule · scores · standings'),
                    h('div', { color: LIME, fontWeight: 600 }, host)),
            ),
        ),
    ));
}

/** The site-wide picture (public/og-image.png); see scripts/render-og-default.ts. */
export async function renderDefaultImage(host: string): Promise<Buffer> {
    const feature = (text: string) => h('div', {
        alignItems: 'center', gap: 12, fontSize: 26, color: 'rgba(255,255,255,0.88)',
    }, h('div', { width: 12, height: 12, borderRadius: 12, backgroundColor: LIME }), text);

    return toPng(frame(
        h('div', { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', padding: '0 72px', gap: 56 },
            h('div', {
                width: 360, height: 360, borderRadius: 360, alignItems: 'center', justifyContent: 'center',
                backgroundColor: 'rgba(255,255,255,0.96)', boxShadow: '0 20px 60px rgba(0,0,0,0.35)', flexShrink: 0,
            }, img(assets().logo, 300, 300)),
            h('div', { flexDirection: 'column', gap: 18, flexGrow: 1 },
                h('div', { fontSize: 30, fontWeight: 600, color: LIME, letterSpacing: 2 }, 'TENNISTRACK'),
                h('div', { fontSize: 66, fontWeight: 800, lineHeight: 1.08, display: 'block' }, 'Track your tennis journey'),
                h('div', { flexDirection: 'column', gap: 10, marginTop: 10 },
                    feature('Match scores and detailed stats'),
                    feature('Player ratings and rankings'),
                    feature('Tournaments with a live public page'),
                ),
                h('div', { marginTop: 18, fontSize: 24, fontWeight: 600, color: LIME }, host),
            ),
        ),
    ));
}
