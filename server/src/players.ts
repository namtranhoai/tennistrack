/**
 * Player profile routes.
 *
 *   GET  /api/players/:id/profile        profile for members of the player's team
 *   GET  /api/teams/:teamId/my-player    the signed-in user's own player in a team ({ player_id } or null)
 *   POST /api/players/:id/link           { user_id | null } team admin links the player to a member's account;
 *                                        the linked person may also unlink themselves (user_id null)
 *   POST /api/players/:id/claim          an approved member says "this is me" for an unlinked player
 *   POST /api/players/:id/share          { enabled } public page at /p/<token>; team admin or the player themselves
 *   GET  /api/public/players/:token      public profile (no login), only while sharing is on
 *
 * players.user_id and players.public_token are only written here: /api/query
 * drops them from raw writes (see PROTECTED_COLUMNS in query.ts).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { pool } from './db.js';
import { ApiError } from './query.js';
import { requireUser } from './auth.js';
import { logActivity } from './activity.js';
import { loadPlayerProfile, type PlayerProfile } from './playerStats.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface PlayerRow {
    player_id: number;
    team_id: string;
    user_id: string | null;
    public_token: string | null;
    full_name: string;
}

function playerIdParam(request: FastifyRequest): number {
    const id = Number((request.params as Record<string, string>).id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new ApiError(400, 'Invalid player id');
    return id;
}

/** The player, if the user is an approved member of its team (404 otherwise, so ids don't leak). */
async function playerForMember(userId: string, playerId: number) {
    const { rows } = await pool.query<PlayerRow & { is_member: boolean; is_admin: boolean }>(
        `select p.player_id, p.team_id, p.user_id, p.public_token, p.full_name,
                app_is_member(p.team_id, $2::uuid) as is_member, app_is_admin(p.team_id, $2::uuid) as is_admin
           from players p where p.player_id = $1`,
        [playerId, userId]
    );
    const p = rows[0];
    if (!p || !p.team_id || !p.is_member) throw new ApiError(404, 'Player not found', 'not_found');
    return { ...p, player_id: Number(p.player_id) }; // bigint comes back as a string
}

/** Fields safe to show to anyone with the public link: no notes, birth date or gender. */
export function publicProfile(p: PlayerProfile) {
    const { player, summary, rating, tournaments, matches } = p;
    return {
        player: {
            player_id: player.player_id,
            full_name: player.full_name,
            avatar_url: player.avatar_url,
            level: player.level,
            dominant_hand: player.dominant_hand,
            backhand_type: player.backhand_type,
            team_name: player.team_name,
        },
        summary: { ...summary, opponents: summary.opponents.slice(0, 8), partners: summary.partners.slice(0, 5) },
        rating,
        tournaments: tournaments.slice(0, 20),
        matches: matches.slice(0, 20),
    };
}

export async function loadPublicPlayer(token: string) {
    if (!UUID.test(token)) return null;
    const { rows } = await pool.query<{ player_id: string; team_id: string }>(
        'select player_id, team_id from players where public_token = $1::uuid and team_id is not null',
        [token]
    );
    if (!rows[0]) return null;
    return loadPlayerProfile(rows[0].team_id, Number(rows[0].player_id));
}

export async function registerPlayerRoutes(app: FastifyInstance) {
    app.get('/api/players/:id/profile', async request => {
        const userId = await requireUser(request);
        const p = await playerForMember(userId, playerIdParam(request));
        const profile = await loadPlayerProfile(p.team_id, p.player_id);
        if (!profile) throw new ApiError(404, 'Player not found', 'not_found');
        let linked: { user_id: string; name: string | null } | null = null;
        if (p.user_id) {
            const { rows } = await pool.query(
                `select u.id, coalesce(nullif(pr.full_name, ''), nullif(u.full_name, ''), u.email::text) as name
                   from app_users u left join profiles pr on pr.id = u.id where u.id = $1`,
                [p.user_id]
            );
            linked = { user_id: p.user_id, name: rows[0]?.name ?? null };
        }
        const isMe = p.user_id === userId;
        return {
            data: {
                ...profile,
                link: linked,
                isMe,
                canManageLink: p.is_admin,
                canShare: p.is_admin || isMe,
                publicToken: p.public_token,
            },
        };
    });

    app.get('/api/teams/:teamId/my-player', async request => {
        const userId = await requireUser(request);
        const teamId = String((request.params as Record<string, string>).teamId ?? '');
        if (!UUID.test(teamId)) throw new ApiError(400, 'Invalid team id');
        const { rows } = await pool.query(
            `select player_id, full_name from players
              where team_id = $1::uuid and user_id = $2::uuid and app_is_member($1::uuid, $2::uuid)`,
            [teamId, userId]
        );
        return { data: rows[0] ? { player_id: Number(rows[0].player_id), full_name: rows[0].full_name } : null };
    });

    app.post('/api/players/:id/link', async request => {
        const userId = await requireUser(request);
        const p = await playerForMember(userId, playerIdParam(request));
        const raw = (request.body as Record<string, unknown> | null)?.user_id;
        const target = raw === null || raw === undefined || raw === '' ? null : String(raw);
        if (target !== null && !UUID.test(target)) throw new ApiError(400, 'Invalid user id');
        const selfUnlink = target === null && p.user_id === userId;
        if (!p.is_admin && !selfUnlink) throw new ApiError(403, 'Only team admins can link players to accounts', '42501');
        if (target) {
            const { rows } = await pool.query('select app_is_member($1::uuid, $2::uuid) as ok', [p.team_id, target]);
            if (!rows[0]?.ok) throw new ApiError(400, 'That account is not an approved member of this team', 'not_member');
            const { rows: taken } = await pool.query(
                'select full_name from players where team_id = $1::uuid and user_id = $2::uuid and player_id <> $3',
                [p.team_id, target, p.player_id]
            );
            if (taken[0]) throw new ApiError(409, `That account is already linked to ${taken[0].full_name}`, 'already_linked');
        }
        await pool.query('update players set user_id = $2 where player_id = $1', [p.player_id, target]);
        void logActivity(request, {
            userId, action: target ? 'player.link' : 'player.unlink', entity: 'players', entityId: String(p.player_id),
            teamId: p.team_id, details: { user_id: target ?? p.user_id },
        });
        return { data: { user_id: target } };
    });

    app.post('/api/players/:id/claim', async request => {
        const userId = await requireUser(request);
        const p = await playerForMember(userId, playerIdParam(request));
        if (p.user_id === userId) return { data: { user_id: userId } };
        if (p.user_id) throw new ApiError(409, 'This player is already linked to another account. Ask a team admin.', 'already_linked');
        const { rows: taken } = await pool.query(
            'select full_name from players where team_id = $1::uuid and user_id = $2::uuid',
            [p.team_id, userId]
        );
        if (taken[0]) throw new ApiError(409, `You are already linked to ${taken[0].full_name}`, 'already_linked');
        // Only claim if still unlinked (two people pressing at once)
        const res = await pool.query('update players set user_id = $2 where player_id = $1 and user_id is null', [p.player_id, userId]);
        if (!res.rowCount) throw new ApiError(409, 'This player is already linked to another account. Ask a team admin.', 'already_linked');
        void logActivity(request, { userId, action: 'player.claim', entity: 'players', entityId: String(p.player_id), teamId: p.team_id });
        return { data: { user_id: userId } };
    });

    app.post('/api/players/:id/share', async request => {
        const userId = await requireUser(request);
        const p = await playerForMember(userId, playerIdParam(request));
        if (!p.is_admin && p.user_id !== userId) {
            throw new ApiError(403, 'Only team admins or the player themselves can share this profile', '42501');
        }
        const enabled = (request.body as Record<string, unknown> | null)?.enabled === true;
        const token = enabled ? p.public_token ?? randomUUID() : null;
        await pool.query('update players set public_token = $2 where player_id = $1', [p.player_id, token]);
        void logActivity(request, {
            userId, action: enabled ? 'player.share' : 'player.unshare', entity: 'players', entityId: String(p.player_id), teamId: p.team_id,
        });
        return { data: { public_token: token } };
    });

    app.get('/api/public/players/:token', {
        config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
    }, async request => {
        const { token } = request.params as { token: string };
        const profile = await loadPublicPlayer(token);
        return { data: profile ? publicProfile(profile) : null };
    });
}
