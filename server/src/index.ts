import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pool } from './db.js';
import { registerAuthRoutes, requireUser } from './auth.js';
import { registerTeamRoutes } from './team.js';
import { registerSystemRoutes } from './system.js';
import { ApiError, executeQuery, loadColumns, type QueryRequest, type WriteInfo } from './query.js';
import { logActivity, logWrite, registerActivityRoutes } from './activity.js';
import { registerPasswordResetRoutes } from './passwordReset.js';
import { registerShareRoutes } from './share.js';

const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || './uploads');
const MAX_AVATAR_BYTES = 3 * 1024 * 1024;
const AVATAR_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png' };

const app = Fastify({
    logger: { level: process.env.LOG_LEVEL || 'info' },
    bodyLimit: 5 * 1024 * 1024,
    trustProxy: true,
});

await app.register(cookie);
await app.register(rateLimit, { global: false });
await app.register(multipart, { limits: { fileSize: MAX_AVATAR_BYTES, files: 1 } });
await mkdir(path.join(UPLOAD_DIR, 'avatars'), { recursive: true });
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

app.post('/api/query', async request => {
    const userId = await requireUser(request);
    const req = request.body as QueryRequest;
    const info: WriteInfo = { ids: [] };
    const data = await executeQuery(userId, req, info);
    if (req?.action && req.action !== 'select') logWrite(request, userId, req, info.ids);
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

    if (name === 'replace_team_rating_history') {
        const userId = await requireUser(request);
        const teamId = String(args.p_team_id ?? '');
        const { rows: ok } = await pool.query('select app_can_edit($1::uuid, $2::uuid) as ok', [teamId, userId]);
        if (!ok[0]?.ok) throw new ApiError(403, 'You cannot change this team\'s data', '42501');
        const { rows } = await pool.query('select replace_team_rating_history($1::uuid, $2::jsonb) as data', [
            teamId,
            JSON.stringify(args.p_rows ?? []),
        ]);
        void logActivity(request, { userId, action: 'rating.recalculate', entity: 'teams', entityId: teamId, teamId, details: { count: rows[0].data } });
        return { data: rows[0].data };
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

await loadColumns();
const port = Number(process.env.PORT || 3001);
const host = process.env.HOST || '127.0.0.1';
await app.listen({ port, host });
