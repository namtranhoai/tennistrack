import { tr } from '@/lib/i18n';
import type { ReactNode } from 'react';
import { LanguageSelect } from '@/components/layout/LanguageSelect';

/** The dark page with the logo and a white card, as on the login page. */
export default function AuthCard({ children }: { children: ReactNode }) {
    return (
        <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[#132d24] to-[#1a3d32] px-4">
            <div className="max-w-md w-full">
                <div className="text-center mb-6">
                    <img src="/logo.png" alt={tr('TenniTrack')} className="h-24 mx-auto" />
                </div>
                <div className="bg-white rounded-lg shadow-xl p-8">{children}</div>
                <LanguageSelect className="mt-4 flex justify-center text-white/80" />
            </div>
        </div>
    );
}

export const authInput =
    'w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#a3cf08] focus:border-transparent';
export const authButton =
    'w-full py-3 px-4 bg-[#a3cf08] text-[#132d24] font-semibold rounded-lg hover:bg-[#8fb507] transition-colors disabled:opacity-50';
