/**
 * Interface languages. The English text in the code is the key:
 *
 *   tr('Save changes')
 *   tr('{n} matches', { n: matches.length })
 *
 * One English word with two meanings gets a hint that is not shown: tr('Open##category').
 * Vietnamese texts are in src/locales/vi.ts; one that is missing there shows in
 * English. The language is fixed while the page is open (setLanguage reloads it),
 * so tr() also works outside components.
 */
export const LANGUAGES = { en: 'English', vi: 'Tiếng Việt' } as const;
export type Language = keyof typeof LANGUAGES;

const STORAGE_KEY = 'tt_lang';

function storedLanguage(): Language {
    try {
        return localStorage.getItem(STORAGE_KEY) === 'vi' ? 'vi' : 'en';
    } catch {
        return 'en'; // storage blocked, or not in a browser
    }
}

export const language: Language = storedLanguage();

/** For toLocaleDateString and Intl. English keeps the date format of the browser. */
export const dateLocale: string | undefined = language === 'en' ? undefined : 'vi-VN';

let dictionary: Record<string, string> = {};

/** Must finish before any module that calls tr() is loaded (src/main.tsx). */
export async function loadLanguage(): Promise<void> {
    document.documentElement.lang = language;
    if (language === 'vi') dictionary = (await import('../locales/vi')).vi;
}

export function setLanguage(next: Language): void {
    try {
        localStorage.setItem(STORAGE_KEY, next);
    } catch {
        return; // storage blocked: the choice cannot be kept
    }
    window.location.reload();
}

export function tr(text: string, values?: Record<string, string | number | boolean | null | undefined>): string {
    const translated = dictionary[text] ?? text.split('##')[0];
    if (!values) return translated;
    // null and false show nothing, as they do in JSX
    return translated.replace(/\{(\w+)\}/g, (whole, name) => {
        if (!(name in values)) return whole;
        const v = values[name];
        return v == null || typeof v === 'boolean' ? '' : String(v);
    });
}
