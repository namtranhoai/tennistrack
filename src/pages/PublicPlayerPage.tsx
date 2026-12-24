import { LanguageSelect } from '@/components/layout/LanguageSelect';
import { tr } from '@/lib/i18n';
import { useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { usePublicPlayerProfile } from '@/hooks/usePlayerProfile';
import { ProfileBody, ProfileHero } from '@/components/profile/ProfileViews';

/** Read-only player profile for anyone with the share link (no login). */
export default function PublicPlayerPage() {
    const { token } = useParams<{ token: string }>();
    const { data: profile, isLoading, error } = usePublicPlayerProfile(token);
    const name = profile?.player.full_name;

    // Browser tab title (link previews get theirs from the server, see deploy/nginx.conf)
    useEffect(() => {
        if (!name) return;
        const before = document.title;
        document.title = `${name} · TennisTrack`;
        return () => { document.title = before; };
    }, [name]);

    if (isLoading) return <div className="min-h-screen grid place-items-center text-muted-foreground">{tr('Loading…')}</div>;
    if (error || !profile) {
        return (
            <div className="min-h-screen grid place-items-center p-6 text-center">
                <div className="space-y-2">
                    <p className="text-lg font-semibold">{tr('This link does not work')}</p>
                    <p className="text-sm text-muted-foreground">{tr('The player may have stopped sharing their profile.')}</p>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-gray-50 pt-[env(safe-area-inset-top)]">
            <main className="max-w-5xl mx-auto px-3 sm:px-4 py-4 sm:py-6 space-y-4">
                <ProfileHero profile={profile} />
                <ProfileBody profile={profile} linked={false} />
                <footer className="py-6 text-center text-xs text-muted-foreground">
                    <a href="/" className="inline-flex items-center gap-2 hover:underline">
                        <img src="/logo.png" alt="" className="h-6" />{tr('Tracked with TennisTrack')}
                    </a>
                    <LanguageSelect className="mt-3 flex justify-center" />
                </footer>
            </main>
        </div>
    );
}
