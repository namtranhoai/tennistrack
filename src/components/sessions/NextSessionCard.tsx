import { tr } from '@/lib/i18n';
import { Link } from 'react-router-dom';
import { useSessions } from '@/hooks/useSessions';
import { SessionCard } from './SessionCard';

/** The next club session, to answer in one tap. Hidden while there is none. */
export function NextSessionCard() {
    const { data } = useSessions();
    const next = data?.sessions.find(s => !s.started);
    if (!next) return null;
    return (
        <section aria-labelledby="next-session-heading" className="space-y-2">
            <div className="flex items-baseline justify-between gap-3">
                <h2 id="next-session-heading" className="font-semibold">{tr('Next session')}</h2>
                <Link to="/dashboard/sessions" className="text-sm font-medium text-[#132d24] underline-offset-4 hover:underline">{tr('All sessions')}</Link>
            </div>
            <SessionCard session={next} me={data!.me} showPeople={false} />
        </section>
    );
}
