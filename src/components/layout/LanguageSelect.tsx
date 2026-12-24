import { Languages } from 'lucide-react';
import { LANGUAGES, language, setLanguage, type Language } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** Choice of interface language, remembered in this browser. */
export function LanguageSelect({ className }: { className?: string }) {
    return (
        <label className={cn('inline-flex items-center gap-1.5 text-sm', className)}>
            <Languages className="h-4 w-4 shrink-0" aria-hidden />
            <select
                aria-label="Language / Ngôn ngữ"
                value={language}
                onChange={e => setLanguage(e.target.value as Language)}
                className="cursor-pointer rounded bg-transparent py-1 font-medium focus:outline-none focus:ring-2 focus:ring-[#a3cf08]"
            >
                {Object.entries(LANGUAGES).map(([code, name]) => (
                    <option key={code} value={code} className="text-gray-900">{name}</option>
                ))}
            </select>
        </label>
    );
}
