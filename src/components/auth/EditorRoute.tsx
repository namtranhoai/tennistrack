import { tr } from '@/lib/i18n';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTeamRole } from '@/hooks/useTeamRole';

/** Pages that only add or change data. Viewers get a short note instead. */
export default function EditorRoute({ children }: { children: ReactNode }) {
    const { canEdit } = useTeamRole();
    if (canEdit) return <>{children}</>;
    return (
        <div className="max-w-xl mx-auto py-12 text-center">
            <h2 className="text-xl font-semibold text-gray-900 mb-2">{tr('View only')}</h2>
            <p className="text-gray-600 mb-6">
                {tr('Your role in this team is Viewer, so you can see results but not add or change them. Ask a team admin if you need to edit.')}
            </p>
            <Link to="/dashboard" className="text-[#132d24] font-semibold underline">
                {tr('Back to dashboard')}
            </Link>
        </div>
    );
}
