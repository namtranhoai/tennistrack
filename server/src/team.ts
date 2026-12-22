/**
 * Team member management for team admins: list members with their email,
 * add accounts, approve requests, change roles, remove members and reset
 * passwords. Everything here needs the caller to be an active admin of the team,
 * or a system admin (SYSTEM_ADMIN_EMAILS), who can manage any team.
 * Every change is written to the activity log (team.* actions).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { clearLoginAttempts } from './loginAttempts.js';
import { pool } from './db.js';
import { ApiError } from './query.js';
import { cleanEmail, generateTempPassword, hashPassword, requireUser } from './auth.js';
import { logActivity } from './activity.js';
import { notifyTeamJoined } from './notifyEvents.js';
import { isSystemAdmin } from './systemAdmin.js';

export const ROLES = ['admin', 'member', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanRole(value: unknown, fallback?: Role): Role {
    if (value === undefined && fallback) return fallback;
    if (typeof value === 'string' && (ROLES as readonly string[]).includes(value)) return value as Role;
    throw new ApiError(400, 'Role must be admin, member or viewer', 'invalid_role');
}

function uuidParam(value: unknown, what: string): string {
    const s = String(value ?? '');
    if (!UUID.test(s)) throw new ApiError(400, `Invalid ${what}`);
    return s;
}

interface TeamAdmin {
    userId: string;
    teamId: string;
    /** Acting as system admin rather than as an admin of this team. */
    system: boolean;
    /** Is a system admin (SYSTEM_ADMIN_EMAILS), even when also an admin of this team. */
    superAdmin: boolean;
}

async function requireTeamAdmin(request: FastifyRequest): Promise<TeamAdmin> {
    const userId = await requireUser(request);
    const teamId = uuidParam((request.params as Record<string, string>).teamId, 'team id');
    const { rows } = await pool.query('select app_is_admin($1::uuid, $2::uuid) as ok', [teamId, userId]);
    const superAdmin = await isSystemAdmin(userId);
    if (rows[0]?.ok) return { userId, teamId, system: false, superAdmin };
    if (superAdmin) {
        const { rowCount } = await pool.query('select 1 from teams where id = $1', [teamId]);
        if (!rowCount) throw new ApiError(404, 'Team not found', 'not_found');
        return { userId, teamId, system: true, superAdmin: true };
    }
    throw new ApiError(403, 'Only team admins can manage members', '42501');
}

/** Records a member-management action under the team it changed. */
function logTeamAction(
    request: FastifyRequest,
    who: TeamAdmin,
    action: string,
    target: { id: string; user_id: string } | null,
    details: Record<string, unknown> = {}
) {
    // Moving someone, or adding someone waiting on another team, uses system admin rights even on their own team.
    const asSystemAdmin = who.system || (who.superAdmin && (action === 'team.member_move' || !!details.withdrawn_requests));
    void logActivity(request, {
        userId: who.userId,
        action,
        teamId: who.teamId,
        entity: 'team_members',
        entityId: target?.id ?? null,
        details: { ...details, ...(target ? { target_user_id: target.user_id } : {}), ...(asSystemAdmin ? { as_system_admin: true } : {}) },
    });
}

interface MembershipRow {
    id: string;
    team_id: string;
    user_id: string;
    role: Role;
    status: 'pending' | 'approved' | 'rejected';
    is_active: boolean;
}

async function loadMembership(teamId: string, id: string): Promise<MembershipRow> {
    const { rows } = await pool.query<MembershipRow>(
        'select id, team_id, user_id, role, status, is_active from team_members where id = $1 and team_id = $2',
        [id, teamId]
    );
    if (!rows[0]) throw new ApiError(404, 'Member not found in this team', 'not_found');
    return rows[0];
}

/** Each user belongs to at most one team. */
async function assertNoOtherTeam(userId: string, teamId: string) {
    const { rowCount } = await pool.query(
        "select 1 from team_members where user_id = $1 and team_id <> $2 and status = 'approved'",
        [userId, teamId]
    );
    if (rowCount) throw new ApiError(400, 'This account already belongs to another team', 'already_in_team');
}

const MEMBER_SELECT = `
    select tm.id, tm.team_id, tm.user_id, tm.role, tm.status, tm.is_active, tm.created_at,
           u.email, coalesce(p.full_name, u.full_name) as full_name,
           u.last_sign_in_at, u.must_change_password, u.locked_at is not null as locked,
           (tm.added_directly_at is not null and (u.last_sign_in_at is null or u.last_sign_in_at < tm.added_directly_at))
               as awaiting_sign_in
    from team_members tm
    join app_users u on u.id = tm.user_id
    left join profiles p on p.id = tm.user_id`;

async function memberById(id: string) {
    const { rows } = await pool.query(`${MEMBER_SELECT} where tm.id = $1`, [id]);
    return rows[0] ?? null;
}

function noStore(reply: FastifyReply) {
    // Responses carrying a temporary password must not be cached anywhere.
    reply.header('Cache-Control', 'no-store');
}

export async function registerTeamRoutes(app: FastifyInstance) {
    // Members and pending requests, with emails (only admins see emails).
    app.get('/api/teams/:teamId/members', async request => {
        const { teamId } = await requireTeamAdmin(request);
        const { rows } = await pool.query(
            `${MEMBER_SELECT} where tm.team_id = $1 and tm.status in ('approved', 'pending')
             order by tm.status, tm.created_at`,
            [teamId]
        );
        return { data: rows };
    });

    // Add someone by email. A new email gets an account with a temporary password.
    // An existing account:
    //   - asked to join this team: the request is approved;
    //   - in no team at all: added directly. So that a team admin cannot take
    //     the account over, they cannot reset its password until the person has
    //     signed in after being added (added_directly_at);
    //   - waiting on another team, or in another team: refused for team admins.
    //     A system admin can add it anyway (other requests are withdrawn) and,
    //     with move: true, move it out of its current team.
    app.post('/api/teams/:teamId/members', async (request, reply) => {
        const who = await requireTeamAdmin(request);
        const { teamId } = who;
        const body = (request.body ?? {}) as Record<string, unknown>;
        const email = cleanEmail(body.email);
        const role = cleanRole(body.role, 'member');
        const fullName = String(body.full_name ?? '').trim().slice(0, 200) || null;
        const move = body.move === true;

        const client = await pool.connect();
        try {
            await client.query('begin');
            const { rows: users } = await client.query('select id from app_users where email = $1', [email]);
            if (users[0]) {
                const userId = users[0].id as string;
                const { rows: own } = await client.query(
                    'select id, status from team_members where team_id = $1 and user_id = $2',
                    [teamId, userId]
                );
                if (own[0]?.status === 'approved') {
                    throw new ApiError(400, 'This account is already a member of the team', 'already_member');
                }
                const { rows: elsewhere } = await client.query(
                    `select tm.id, tm.team_id, tm.status, t.name as team_name from team_members tm join teams t on t.id = tm.team_id
                     where tm.user_id = $1 and tm.team_id <> $2 and tm.status <> 'rejected'`,
                    [userId, teamId]
                );
                const currentTeam = elsewhere.find(m => m.status === 'approved');
                const otherRequests = elsewhere.filter(m => m.status === 'pending');
                const wasRequest = own[0]?.status === 'pending';

                if (currentTeam && !(who.superAdmin && move)) {
                    throw new ApiError(
                        400,
                        who.superAdmin
                            ? `This account is in ${currentTeam.team_name}. Use "Move to team" on the Accounts page to move it.`
                            : 'This account already belongs to another team',
                        'already_in_team'
                    );
                }
                if (!wasRequest && !who.superAdmin && otherRequests.length) {
                    throw new ApiError(
                        400,
                        'This person has asked to join another team. They can cancel that request and ask to join yours, or a system admin can add them.',
                        'pending_elsewhere'
                    );
                }
                let withdrawn = 0;
                if (who.superAdmin && elsewhere.length) {
                    await client.query('delete from team_members where id = any($1::uuid[])', [elsewhere.map(m => m.id)]);
                    withdrawn = otherRequests.length;
                }
                const direct = !wasRequest && !who.superAdmin;
                let membershipId: string;
                if (own[0]) {
                    await client.query(
                        `update team_members set status = 'approved', role = $2, is_active = true,
                                added_directly_at = case when $3 then now() else null end
                         where id = $1`,
                        [own[0].id, role, direct]
                    );
                    membershipId = own[0].id;
                } else {
                    const { rows: m } = await client.query(
                        `insert into team_members (team_id, user_id, role, status, is_active, added_directly_at)
                         values ($1, $2, $3, 'approved', true, case when $4 then now() else null end) returning id`,
                        [teamId, userId, role, direct]
                    );
                    membershipId = m[0].id;
                }
                await client.query('commit');
                const action = currentTeam ? 'team.member_move' : wasRequest ? 'team.member_approve' : 'team.member_add';
                void notifyTeamJoined(userId, teamId, role);
                logTeamAction(request, who, action, { id: membershipId, user_id: userId }, {
                    role,
                    ...(wasRequest ? {} : { existing_account: true }),
                    ...(withdrawn ? { withdrawn_requests: withdrawn } : {}),
                    ...(currentTeam ? { from_team_id: currentTeam.team_id, from_team_name: currentTeam.team_name } : {}),
                });
                return { data: { member: await memberById(membershipId), temp_password: null, created_account: false } };
            }

            const tempPassword = generateTempPassword();
            const { rows: created } = await client.query(
                `insert into app_users (email, password_hash, full_name, must_change_password)
                 values ($1, $2, $3, true) returning id`,
                [email, await hashPassword(tempPassword), fullName]
            );
            const userId = created[0].id as string;
            await client.query('insert into profiles (id, full_name) values ($1, $2) on conflict (id) do nothing', [
                userId,
                fullName ?? email,
            ]);
            const { rows: m } = await client.query(
                `insert into team_members (team_id, user_id, role, status, is_active)
                 values ($1, $2, $3, 'approved', true) returning id`,
                [teamId, userId, role]
            );
            await client.query('commit');
            logTeamAction(request, who, 'team.member_add', { id: m[0].id, user_id: userId }, { role, created_account: true });
            void notifyTeamJoined(userId, teamId, role);
            noStore(reply);
            return { data: { member: await memberById(m[0].id), temp_password: tempPassword, created_account: true } };
        } catch (err) {
            await client.query('rollback');
            throw err;
        } finally {
            client.release();
        }
    });

    // Change role, approve/reject a request, or (de)activate a member.
    app.patch('/api/teams/:teamId/members/:id', async request => {
        const who = await requireTeamAdmin(request);
        const { userId, teamId } = who;
        const id = uuidParam((request.params as Record<string, string>).id, 'member id');
        const target = await loadMembership(teamId, id);
        const body = (request.body ?? {}) as Record<string, unknown>;
        if (target.user_id === userId) {
            // Keeps at least one admin: the caller is an active admin and cannot demote or deactivate themselves.
            throw new ApiError(400, 'You cannot change your own membership. Ask another admin.', 'self_change');
        }

        const sets: string[] = [];
        const params: unknown[] = [id];
        if (body.role !== undefined) {
            params.push(cleanRole(body.role));
            sets.push(`role = $${params.length}`);
        }
        if (body.is_active !== undefined) {
            if (typeof body.is_active !== 'boolean') throw new ApiError(400, 'is_active must be true or false');
            if (target.status !== 'approved') throw new ApiError(400, 'Only approved members can be (de)activated');
            params.push(body.is_active);
            sets.push(`is_active = $${params.length}`);
        }
        if (body.status !== undefined) {
            if (body.status !== 'approved' && body.status !== 'rejected') {
                throw new ApiError(400, 'status must be approved or rejected');
            }
            if (target.status !== 'pending') throw new ApiError(400, 'This request is no longer pending', 'not_pending');
            if (body.status === 'approved') await assertNoOtherTeam(target.user_id, teamId);
            params.push(body.status);
            sets.push(`status = $${params.length}`);
        }
        if (!sets.length) throw new ApiError(400, 'Nothing to change');
        await pool.query(`update team_members set ${sets.join(', ')} where id = $1`, params);
        const changes: Record<string, unknown> = {};
        if (body.role !== undefined && body.role !== target.role) changes.role = { from: target.role, to: body.role };
        if (body.is_active !== undefined) changes.is_active = body.is_active;
        if (body.status !== undefined) changes.status = body.status;
        const action =
            body.status === 'approved' ? 'team.member_approve'
            : body.status === 'rejected' ? 'team.member_reject'
            : body.is_active === false ? 'team.member_deactivate'
            : body.is_active === true ? 'team.member_activate'
            : 'team.member_role';
        logTeamAction(request, who, action, target, changes);
        if (body.status === 'approved') void notifyTeamJoined(target.user_id, teamId, String(body.role ?? target.role));
        return { data: await memberById(id) };
    });

    // Remove someone from the team. Their account stays; they can ask to join again.
    app.delete('/api/teams/:teamId/members/:id', async request => {
        const who = await requireTeamAdmin(request);
        const { userId, teamId } = who;
        const id = uuidParam((request.params as Record<string, string>).id, 'member id');
        const target = await loadMembership(teamId, id);
        if (target.user_id === userId) throw new ApiError(400, 'You cannot remove yourself from the team', 'self_change');
        await pool.query('delete from team_members where id = $1', [id]);
        logTeamAction(request, who, 'team.member_remove', target, { role: target.role });
        return { data: { ok: true } };
    });

    // Give an approved member a new temporary password. Their sessions end and
    // they must pick their own password at next sign-in. The password is shown
    // once to the admin and never stored or logged in plain text.
    app.post('/api/teams/:teamId/members/:id/reset-password', async (request, reply) => {
        const who = await requireTeamAdmin(request);
        const { userId, teamId } = who;
        const id = uuidParam((request.params as Record<string, string>).id, 'member id');
        const target = await loadMembership(teamId, id);
        if (target.user_id === userId) {
            throw new ApiError(400, 'Use "Change password" to change your own password', 'self_change');
        }
        if (await isSystemAdmin(target.user_id)) {
            throw new ApiError(403, 'A system admin\'s password can only be changed by themselves', 'system_admin');
        }
        if (target.status !== 'approved') {
            throw new ApiError(400, 'Only approved members can have their password reset', 'not_member');
        }
        if (!who.superAdmin && (await memberById(id))?.awaiting_sign_in) {
            throw new ApiError(
                403,
                'You added this existing account yourself, so you can reset its password only after they have signed in. A system admin can reset it now.',
                'awaiting_sign_in'
            );
        }
        const tempPassword = generateTempPassword();
        const { rows: reset } = await pool.query(
            `update app_users set password_hash = $2, must_change_password = true, session_version = session_version + 1
             where id = $1 returning email`,
            [target.user_id, await hashPassword(tempPassword)]
        );
        if (reset[0]) clearLoginAttempts(reset[0].email.toLowerCase());
        logTeamAction(request, who, 'team.password_reset', target);
        noStore(reply);
        return { data: { temp_password: tempPassword } };
    });
}
