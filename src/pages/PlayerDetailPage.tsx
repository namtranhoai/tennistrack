import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, Copy, Link2, Share2, Trash2, UserCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PlayerDashboard } from '@/components/players/PlayerDashboard';
import { ProfileBody, ProfileHero } from '@/components/profile/ProfileViews';
import { useClaimPlayer, useLinkPlayer, useMyPlayer, usePlayerProfile, useSharePlayer } from '@/hooks/usePlayerProfile';
import { listMembers } from '@/services/teamService';
import { useDeletePlayer, usePlayer } from '@/hooks/usePlayers';
import { useTeamRole } from '@/hooks/useTeamRole';
import type { PlayerProfile } from '@/services/playerProfileService';

function errorText(e: unknown): string | null {
    return e ? (e as Error).message || tr('Something went wrong') : null;
}

const heroButton = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-60';

/** "This is me", public link and (for admins) which account this player is. */
function ProfileActions({ profile }: { profile: PlayerProfile }) {
    const playerId = profile.player.player_id;
    const { data: mine } = useMyPlayer();
    const claim = useClaimPlayer();
    const share = useSharePlayer();
    const link = useLinkPlayer();
    const [copied, setCopied] = useState(false);
    const [editingLink, setEditingLink] = useState(false);
    const members = useQuery({
        queryKey: ['team-members', profile.player.team_id],
        queryFn: () => listMembers(profile.player.team_id),
        enabled: profile.canManageLink && editingLink,
    });
    const publicUrl = profile.publicToken ? `${window.location.origin}/p/${profile.publicToken}` : null;
    const err = errorText(claim.error || share.error || link.error);

    const copy = async () => {
        if (!publicUrl) return;
        try {
            if (navigator.share && /Mobi|Android/i.test(navigator.userAgent)) {
                await navigator.share({ title: profile.player.full_name, url: publicUrl });
                return;
            }
            await navigator.clipboard.writeText(publicUrl);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch { /* closed the share sheet */ }
    };

    const canClaim = !profile.link && mine === null;
    if (!canClaim && !profile.canShare && !profile.canManageLink && !profile.isMe) return null;

    return (
        <div className="w-full space-y-2">
            <div className="flex flex-wrap gap-2">
                {canClaim && (
                    <button type="button" className={`${heroButton} bg-[#a3cf08] text-[#132d24] hover:bg-[#b5e01a]`}
                        disabled={claim.isPending} onClick={() => claim.mutate(playerId)}>
                        <UserCheck className="h-4 w-4" />{tr('This is me')}
                    </button>
                )}
                {profile.canShare && (publicUrl ? (
                    <>
                        <button type="button" className={`${heroButton} bg-[#a3cf08] text-[#132d24] hover:bg-[#b5e01a]`} onClick={copy}>
                            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}{copied ? tr('Link copied') : tr('Copy public link')}
                        </button>
                        <button type="button" className={`${heroButton} bg-white/10 hover:bg-white/20`} disabled={share.isPending}
                            onClick={() => share.mutate({ playerId, enabled: false })}>
                            {tr('Stop sharing')}
                        </button>
                    </>
                ) : (
                    <button type="button" className={`${heroButton} bg-white/10 hover:bg-white/20`} disabled={share.isPending}
                        onClick={() => share.mutate({ playerId, enabled: true })}>
                        <Share2 className="h-4 w-4" />{tr('Share public profile')}
                    </button>
                ))}
                {profile.isMe && !profile.canManageLink && (
                    <button type="button" className={`${heroButton} bg-white/10 hover:bg-white/20`} disabled={link.isPending}
                        onClick={() => link.mutate({ playerId, userId: null })}>
                        {tr('This is not me')}
                    </button>
                )}
                {profile.canManageLink && !editingLink && (
                    <button type="button" className={`${heroButton} bg-white/10 hover:bg-white/20`} onClick={() => setEditingLink(true)}>
                        <Link2 className="h-4 w-4" />{profile.link ? tr('Change account') : tr('Link to account')}
                    </button>
                )}
            </div>
            {profile.canManageLink && editingLink && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                    <label htmlFor="link-account" className="text-white/80">{tr('Account:')}</label>
                    <select
                        id="link-account"
                        className="rounded-md bg-white text-gray-900 px-2 py-1.5 text-sm max-w-[16rem]"
                        value={profile.link?.user_id ?? ''}
                        disabled={link.isPending || members.isLoading}
                        onChange={e => link.mutate({ playerId, userId: e.target.value || null }, { onSuccess: () => setEditingLink(false) })}
                    >
                        <option value="">{tr('— Not linked —')}</option>
                        {(members.data ?? []).filter(m => m.status === 'approved').map(m => (
                            <option key={m.user_id} value={m.user_id}>{m.full_name || m.email}</option>
                        ))}
                    </select>
                    <button type="button" className="text-white/70 hover:text-white underline" onClick={() => setEditingLink(false)}>{tr('Done')}</button>
                </div>
            )}
            {publicUrl && <p className="text-xs text-white/60">{tr('Anyone with the link can see this record, rating and recent matches (no notes or birth date).')}</p>}
            {err && <p className="text-sm text-red-200">{err}</p>}
        </div>
    );
}

export default function PlayerDetailPage() {
    const { id } = useParams<{ id: string }>();
    return <PlayerProfileView playerId={parseInt(id || '0')} />;
}

/** The whole profile; also shown at /dashboard/me for the signed-in user's own player. */
export function PlayerProfileView({ playerId, backLink = true }: { playerId: number; backLink?: boolean }) {
    const { data: profile, isLoading, error } = usePlayerProfile(playerId);
    const { data: details } = usePlayer(playerId);
    const { isAdmin } = useTeamRole();
    const deletePlayer = useDeletePlayer();
    const navigate = useNavigate();

    if (isLoading) return <div className="p-8">{tr('Loading player...')}</div>;
    if (error || !profile) return <div className="p-8">{tr('Player not found')}</div>;
    const p = profile.player;

    const handleDelete = () => {
        if (!confirm(tr('Delete {full_name}? Their profile and rating go away. Matches they played stay with the name only, and Elo ratings are recalculated. You can restore the player on the Team Admin page for 90 days.', { full_name: p.full_name }))) return;
        deletePlayer.mutate(playerId, { onSuccess: () => navigate('/dashboard/players', { replace: true }) });
    };

    const badge = profile.isMe
        ? <span className="rounded-full bg-[#a3cf08] px-2.5 py-0.5 text-xs font-semibold text-[#132d24]">{tr('You')}</span>
        : profile.link
            ? <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-xs text-white/85">{profile.link.name ?? tr('Linked account')}</span>
            : null;

    return (
        <div className="space-y-6">
            {backLink && <div className="flex items-center gap-2">
                <Link to="/dashboard/players">
                    <Button variant="ghost" size="sm" className="gap-1"><ArrowLeft className="h-4 w-4" />{tr('Players')}</Button>
                </Link>
            </div>}

            <ProfileHero profile={profile} badge={badge} actions={<ProfileActions profile={profile} />} />

            <ProfileBody profile={profile} linked />

            {/* Detailed technical stats (serve, winners, surfaces...) */}
            <PlayerDashboard playerId={playerId} detailOnly />

            <div className="rounded-xl border bg-card text-card-foreground shadow-sm p-6 space-y-4">
                <h3 className="font-semibold text-lg">{tr('Profile')}</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-sm">
                    <div><p className="text-muted-foreground">{tr('Level')}</p><p className="font-medium">{p.level || '-'}</p></div>
                    <div><p className="text-muted-foreground">{tr('Gender')}</p><p className="font-medium capitalize">{tr(p.gender || '-')}</p></div>
                    <div><p className="text-muted-foreground">{tr('Dominant Hand')}</p><p className="font-medium capitalize">{tr(p.dominant_hand || '-')}</p></div>
                    <div><p className="text-muted-foreground">{tr('Backhand')}</p><p className="font-medium capitalize">{tr(p.backhand_type || '-')}</p></div>
                    <div><p className="text-muted-foreground">{tr('Birth Date')}</p><p className="font-medium">{details?.birth_date || '-'}</p></div>
                    <div><p className="text-muted-foreground">{tr('First match')}</p><p className="font-medium">{profile.summary.firstMatch || '-'}</p></div>
                    <div><p className="text-muted-foreground">{tr('Sets / games')}</p><p className="font-medium tabular-nums">{profile.summary.setsWon}–{profile.summary.setsLost} / {profile.summary.gamesWon}–{profile.summary.gamesLost}</p></div>
                </div>
                {details?.notes && (
                    <div className="pt-2">
                        <p className="text-muted-foreground text-sm">{tr('Notes')}</p>
                        <p className="text-sm mt-1 whitespace-pre-wrap">{details.notes}</p>
                    </div>
                )}
            </div>

            {backLink && isAdmin && (
                <div className="flex flex-wrap items-center justify-end gap-3">
                    {deletePlayer.isError && (
                        <p role="alert" className="text-sm text-red-600">{tr('Could not delete the player. Please try again.')}</p>
                    )}
                    <Button
                        variant="outline"
                        className="gap-2 text-red-600 hover:text-red-700 hover:bg-red-50"
                        onClick={handleDelete}
                        disabled={deletePlayer.isPending}
                    >
                        <Trash2 className="h-4 w-4" />
                        {deletePlayer.isPending ? tr('Deleting...') : tr('Delete Player')}
                    </Button>
                </div>
            )}
        </div>
    );
}
