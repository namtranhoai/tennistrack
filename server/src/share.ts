// Link previews for shared pages (Facebook, Zalo, Messenger, X, LinkedIn, Slack...).
//
// Crawlers do not run JavaScript, so the SPA's index.html can only carry the
// site-wide defaults. For public tournament links (/t/<token>) nginx serves
// index.html through SSI and pulls the page-specific tags from
//   GET /api/share/meta/t/:token          -> <title> + Open Graph / Twitter tags
// and the tags point at an image drawn for that tournament:
//   GET /api/share/image/t/:token.png     -> 1200x630 PNG
// If the API is down or the token is unknown, nginx falls back to the defaults.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { pool } from './db.js';
import {
    describeTournament, imageVersion, OG_HEIGHT, OG_WIDTH, renderTournamentImage, SITE_NAME, type ShareTournament,
    describePlayer, playerImageVersion, renderPlayerImage, type SharePlayer,
} from './ogImage.js';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { loadPublicPlayer } from './players.js';

const TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function loadShareTournament(token: string): Promise<(ShareTournament & { posterUrl: string | null }) | null> {
    if (!TOKEN_RE.test(token)) return null;
    const { rows } = await pool.query(
        // poster_url read through to_jsonb so this works before and after that column exists
        `select t.name, to_jsonb(t)->>'poster_url' as poster_url, to_char(t.event_date, 'YYYY-MM-DD') as event_date, t.location, t.format, t.status,
                (select count(*)::int from tournament_pairs p where p.tournament_id = t.id and p.status = 'confirmed') as pairs,
                (select count(*)::int from tournament_events e where e.tournament_id = t.id) as events,
                (select count(*)::int from matches m where m.tournament_id = t.id) as total,
                (select count(*)::int from matches m where m.tournament_id = t.id and m.status = 'completed') as played
           from tournaments t
          where t.public_token = $1::uuid`,
        [token]
    );
    const r = rows[0];
    if (!r) return null;
    return {
        name: r.name, eventDate: r.event_date, location: r.location, format: r.format, status: r.status, events: r.events,
        pairs: r.pairs, played: r.played, total: r.total,
        posterUrl: typeof r.poster_url === 'string' && r.poster_url.startsWith('/uploads/') ? r.poster_url : null,
    };
}

/** Public player profile (/p/<token>) for link previews. */
export async function loadSharePlayer(token: string): Promise<SharePlayer | null> {
    const profile = await loadPublicPlayer(token);
    if (!profile) return null;
    let avatar: string | null = null;
    const url = profile.player.avatar_url;
    const m = typeof url === 'string' ? /^\/uploads\/avatars\/([0-9a-f-]{36})\.(jpg|png)$/i.exec(url) : null;
    if (m) {
        try {
            const buf = await readFile(path.join(path.resolve(process.env.UPLOAD_DIR || './uploads'), 'avatars', `${m[1]}.${m[2]}`));
            avatar = `data:image/${m[2].toLowerCase() === 'png' ? 'png' : 'jpeg'};base64,${buf.toString('base64')}`;
        } catch {
            avatar = null;
        }
    }
    const s = profile.summary;
    return {
        name: profile.player.full_name, teamName: profile.player.team_name,
        played: s.played, wins: s.wins, losses: s.losses, winRate: s.winRate, form: s.form,
        rating: profile.rating?.current ?? null, rank: profile.rating?.rank ?? null, avatar,
    };
}

// ---------------------------------------------------------------------------
// Routes

function siteUrl(request: FastifyRequest): string {
    const fromEnv = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
    if (fromEnv) return fromEnv;
    return `${request.protocol}://${request.host}`;
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function metaTags(tags: { title: string; description: string; url: string; image: string; imageAlt: string; imageSize?: { width: number; height: number } | null; noindex?: boolean }): string {
    const t = esc(tags.title);
    const d = esc(tags.description);
    const lines = [
        `<title>${t}</title>`,
        `<meta name="description" content="${d}" />`,
        tags.noindex ? '<meta name="robots" content="noindex" />' : '',
        `<link rel="canonical" href="${esc(tags.url)}" />`,
        `<meta property="og:type" content="website" />`,
        `<meta property="og:site_name" content="${SITE_NAME}" />`,
        `<meta property="og:title" content="${t}" />`,
        `<meta property="og:description" content="${d}" />`,
        `<meta property="og:url" content="${esc(tags.url)}" />`,
        `<meta property="og:image" content="${esc(tags.image)}" />`,
        ...(tags.imageSize === null ? [] : [
            `<meta property="og:image:type" content="image/png" />`,
            `<meta property="og:image:width" content="${tags.imageSize?.width ?? OG_WIDTH}" />`,
            `<meta property="og:image:height" content="${tags.imageSize?.height ?? OG_HEIGHT}" />`,
        ]),
        `<meta property="og:image:alt" content="${esc(tags.imageAlt)}" />`,
        `<meta name="twitter:card" content="summary_large_image" />`,
        `<meta name="twitter:title" content="${t}" />`,
        `<meta name="twitter:description" content="${d}" />`,
        `<meta name="twitter:image" content="${esc(tags.image)}" />`,
    ];
    return lines.filter(Boolean).map(l => `    ${l}`).join('\n') + '\n';
}

// Small in-memory cache: crawlers from several apps fetch the same picture.
const imageCache = new Map<string, Buffer>();
const IMAGE_CACHE_MAX = 200;

export async function registerShareRoutes(app: FastifyInstance) {
    app.get('/api/share/meta/t/:token', async (request, reply) => {
        const { token } = request.params as { token: string };
        const t = await loadShareTournament(token);
        // Empty body -> nginx shows the site-wide defaults instead
        if (!t) return reply.status(404).type('text/html; charset=utf-8').send('');
        const base = siteUrl(request);
        const html = metaTags({
            title: `${t.name} · ${SITE_NAME}`,
            description: describeTournament(t),
            url: `${base}/t/${token}`,
            // The organiser's poster when there is one, otherwise the drawn picture
            image: t.posterUrl ? `${base}${t.posterUrl}` : `${base}/api/share/image/t/${token}.png?v=${imageVersion(t)}`,
            imageSize: t.posterUrl ? null : { width: OG_WIDTH, height: OG_HEIGHT },
            imageAlt: `${t.name}: schedule, scores and standings`,
            noindex: true,
        });
        return reply.header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').send(html);
    });

    app.get('/api/share/meta/p/:token', async (request, reply) => {
        const { token } = request.params as { token: string };
        const p = await loadSharePlayer(token);
        if (!p) return reply.status(404).type('text/html; charset=utf-8').send('');
        const base = siteUrl(request);
        const html = metaTags({
            title: `${p.name} · ${SITE_NAME}`,
            description: describePlayer(p),
            url: `${base}/p/${token}`,
            image: `${base}/api/share/image/p/${token}.png?v=${playerImageVersion(p)}`,
            imageAlt: `${p.name}: tennis record and recent form`,
            noindex: true,
        });
        return reply.header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').send(html);
    });

    app.get('/api/share/image/p/:file', {
        config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
    }, async (request, reply) => {
        const { file } = request.params as { file: string };
        const token = file.replace(/\.png$/i, '');
        const p = await loadSharePlayer(token);
        if (!p) return reply.status(404).send({ message: 'Not found', code: null });
        const host = new URL(siteUrl(request)).host;
        const key = `p:${token}:${playerImageVersion(p)}:${host}`;
        let png = imageCache.get(key);
        if (!png) {
            png = await renderPlayerImage(p, host);
            if (imageCache.size >= IMAGE_CACHE_MAX) imageCache.delete(imageCache.keys().next().value!);
            imageCache.set(key, png);
        }
        return reply
            .header('Cache-Control', 'public, max-age=300')
            .header('X-Content-Type-Options', 'nosniff')
            .type('image/png')
            .send(png);
    });

    app.get('/api/share/image/t/:file', {
        config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
    }, async (request, reply) => {
        const { file } = request.params as { file: string };
        const token = file.replace(/\.png$/i, '');
        const t = await loadShareTournament(token);
        if (!t) return reply.status(404).send({ message: 'Not found', code: null });
        const host = new URL(siteUrl(request)).host;
        const key = `${token}:${imageVersion(t)}:${host}`;
        let png = imageCache.get(key);
        if (!png) {
            png = await renderTournamentImage(t, host);
            if (imageCache.size >= IMAGE_CACHE_MAX) imageCache.delete(imageCache.keys().next().value!);
            imageCache.set(key, png);
        }
        return reply
            .header('Cache-Control', 'public, max-age=300')
            .header('X-Content-Type-Options', 'nosniff')
            .type('image/png')
            .send(png);
    });
}
