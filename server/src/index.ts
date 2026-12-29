import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pool } from './db.js';
import { rateLimitKey } from './clientIp.js';
import { registerAuthRoutes, requireUser } from './auth.js';
import { registerTeamRoutes } from './team.js';
import { registerSystemRoutes } from './system.js';
import { ApiError, executeQuery, loadColumns, type QueryRequest, type WriteInfo } from './query.js';
import { logActivity, logWrite, registerActivityRoutes } from './activity.js';
import { registerPasswordResetRoutes } from './passwordReset.js';
import { registerShareRoutes } from './share.js';
import { registerPlayerRoutes } from './players.js';
import { registerTournamentRoutes } from './tournaments.js';
import { registerNotificationRoutes } from './notify.js';
import { queueFromWrite } from './notifyEvents.js';
import { recomputeRatings } from './ratings.js';
import { registerMatchRoutes } from './matches.js';
import { registerConfirmationRoutes } from './confirmations.js';
import { registerSessionRoutes } from './sessions.js';
import { registerFundRoutes } from './fund.js';
import { registerTrashRoutes } from './trash.js';
import { registerDigestRoutes, startNotificationWorker } from './notifyWorker.js';

const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || './uploads');
const MAX_AVATAR_BYTES = 3 * 1024 * 1024;
const AVATAR_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png' };
// Tournament posters: bigger than avatars and shown to anyone with a public link.
const MAX_POSTER_BYTES = 5 * 1024 * 1024;
const POSTER_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** The file's first bytes must match the image type it claims to be. */
function looksLikeImage(buf: Buffer, ext: string): boolean {
    if (ext === 'jpg') return buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    if (ext === 'png') return buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (ext === 'webp') return buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
    return false;
}

const app = Fastify({
    logger: { level: process.env.LOG_LEVEL || 'info' },
    bodyLimit: 5 * 1024 * 1024,
    trustProxy: true,
});

await app.register(cookie);
await app.register(rateLimit, { global: false, keyGenerator: rateLimitKey });
await app.register(multipart, { limits: { fileSize: MAX_AVATAR_BYTES, files: 1 } });
await mkdir(path.join(UPLOAD_DIR, 'avatars'), { recursive: true });
await mkdir(path.join(UPLOAD_DIR, 'posters'), { recursive: true });
await app.register(fastifyStatic, {
    root: UPLOAD_DIR,
    prefix: '/uploads/',
    decorateReply: false,
    setHeaders: reply => reply.header('X-Content-Type-Options', 'nosniff'),
});

// Errors come back as { message, code }, the shape src/lib/db.ts expects
app.setErrorHandler((err: unknown, request, reply) => {
    if (err instanceof ApiError) {
        return reply.status(err.status).send({ message: err.message, code: err.code ?? null });
    }
    const e = err as { code?: string; message?: string; statusCode?: number; detail?: string };
    // Postgres errors (unique violation, foreign key, check...) carry a 5-char SQLSTATE
    if (typeof e.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code)) {
        request.log.warn({ err }, 'database error');
        return reply.status(400).send({ message: e.message, code: e.code, details: e.detail ?? null });
    }
    if (e.statusCode && e.statusCode < 500) {
        return reply.status(e.statusCode).send({ message: e.message, code: e.code ?? null });
    }
    request.log.error({ err }, 'unhandled error');
    return reply.status(500).send({ message: 'Internal server error', code: null });
});

app.get('/api/health', async () => {
    await pool.query('select 1');
    return { ok: true };
});

await registerAuthRoutes(app);
await registerTeamRoutes(app);
await registerSystemRoutes(app);
await registerActivityRoutes(app);
await registerPasswordResetRoutes(app);
await registerShareRoutes(app);
await registerPlayerRoutes(app);
await registerMatchRoutes(app);
await registerConfirmationRoutes(app);
await registerSessionRoutes(app);
await registerFundRoutes(app);
await registerTrashRoutes(app);
await registerTournamentRoutes(app);
await registerNotificationRoutes(app);
await registerDigestRoutes(app);

app.post('/api/query', async request => {
    const userId = await requireUser(request);
    const req = request.body as QueryRequest;
    const info: WriteInfo = { ids: [] };
    const data = await executeQuery(userId, req, info);
    if (req?.action && req.action !== 'select') {
        logWrite(request, userId, req, info.ids);
        void queueFromWrite(req, info.ids);
    }
    return { data };
});

app.post('/api/rpc/:name', async request => {
    const { name } = request.params as { name: string };
    const args = (request.body ?? {}) as Record<string, unknown>;

    if (name === 'get_public_tournament') {
        const token = String(args.p_token ?? '');
        if (!/^[0-9a-f-]{36}$/i.test(token)) return { data: null };
        const { rows } = await pool.query('select get_public_tournament($1::uuid) as data', [token]);
        return { data: rows[0]?.data ?? null };
    }

    // The old name is what pages opened before an update still call; the rows they send are ignored.
    if (name === 'recompute_team_ratings' || name === 'replace_team_rating_history') {
        const userId = await requireUser(request);
        const teamId = String(args.p_team_id ?? '');
        const { rows: ok } = await pool.query('select app_can_edit($1::uuid, $2::uuid) as ok', [teamId, userId]);
        if (!ok[0]?.ok) throw new ApiError(403, 'You cannot change this team\'s data', '42501');
        const count = await recomputeRatings(teamId);
        void logActivity(request, { userId, action: 'rating.recalculate', entity: 'teams', entityId: teamId, teamId, details: { count } });
        return { data: count };
    }

    throw new ApiError(404, `Unknown function: ${name}`);
});

app.post('/api/uploads/avatar', async request => {
    await requireUser(request);
    const file = await request.file();
    if (!file) throw new ApiError(400, 'No file uploaded');
    const ext = AVATAR_TYPES[file.mimetype];
    if (!ext) throw new ApiError(400, 'Only JPG and PNG images are allowed');
    const buffer = await file.toBuffer();
    if (file.file.truncated || buffer.length > MAX_AVATAR_BYTES) throw new ApiError(400, 'File must be 3MB or smaller');
    const name = `${randomUUID()}.${ext}`;
    await writeFile(path.join(UPLOAD_DIR, 'avatars', name), buffer);
    return { data: { url: `/uploads/avatars/${name}` } };
});

// Poster for a tournament of team ?team_id=. Only people who can edit that
// team may upload; the returned URL is then saved in tournaments.poster_url.
app.post('/api/uploads/poster', async request => {
    const userId = await requireUser(request);
    const teamId = String((request.query as Record<string, unknown>)?.team_id ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(teamId)) throw new ApiError(400, 'team_id is required');
    const { rows: ok } = await pool.query('select app_can_edit($1::uuid, $2::uuid) as ok', [teamId, userId]);
    if (!ok[0]?.ok) throw new ApiError(403, 'You cannot change this team\'s data', '42501');
    const file = await request.file({ limits: { fileSize: MAX_POSTER_BYTES, files: 1 } });
    if (!file) throw new ApiError(400, 'No file uploaded');
    const ext = POSTER_TYPES[file.mimetype];
    if (!ext) throw new ApiError(400, 'Only JPG, PNG and WebP images are allowed');
    let buffer: Buffer;
    try {
        buffer = await file.toBuffer();
    } catch {
        throw new ApiError(400, 'Poster must be 5MB or smaller');
    }
    if (file.file.truncated || buffer.length > MAX_POSTER_BYTES) throw new ApiError(400, 'Poster must be 5MB or smaller');
    if (!looksLikeImage(buffer, ext)) throw new ApiError(400, 'This file is not a valid image');
    const name = `${randomUUID()}.${ext}`;
    await writeFile(path.join(UPLOAD_DIR, 'posters', name), buffer);
    return { data: { url: `/uploads/posters/${name}` } };
});

await loadColumns();
const port = Number(process.env.PORT || 3001);
const host = process.env.HOST || '127.0.0.1';
await app.listen({ port, host });
startNotificationWorker(app.log);
