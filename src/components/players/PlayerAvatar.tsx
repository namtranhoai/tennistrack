import { useState } from 'react';

interface PlayerAvatarProps {
    url: string | null;
    alt: string;
    size?: 'sm' | 'md' | 'lg' | 'xl';
    className?: string;
}

const sizeClasses = {
    sm: 'w-10 h-10',
    md: 'w-16 h-16',
    lg: 'w-24 h-24',
    xl: 'w-32 h-32',
};

const textSizeClasses = {
    sm: 'text-base',
    md: 'text-2xl',
    lg: 'text-4xl',
    xl: 'text-5xl',
};

// Calm club colours; the same name always gets the same one
const palette = [
    'bg-[#132d24] text-[#a3cf08]',
    'bg-emerald-600 text-white',
    'bg-sky-600 text-white',
    'bg-amber-500 text-white',
    'bg-rose-500 text-white',
    'bg-violet-600 text-white',
    'bg-teal-600 text-white',
    'bg-orange-500 text-white',
];

/** Vietnamese names put the given name last ("Nguyễn Văn An" → "A"). */
export function initialOf(name: string): string {
    const words = name.trim().split(/\s+/).filter(Boolean);
    return (words[words.length - 1] || '?').charAt(0).toUpperCase();
}

function colourFor(name: string): string {
    let h = 0;
    for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return palette[h % palette.length];
}

export function PlayerAvatar({ url, alt, size = 'md', className = '' }: PlayerAvatarProps) {
    const [imageError, setImageError] = useState(false);

    if (!url || imageError) {
        return (
            <div
                role="img"
                aria-label={alt}
                className={`${sizeClasses[size]} ${textSizeClasses[size]} ${colourFor(alt)} ${className} rounded-full flex items-center justify-center font-bold select-none`}
            >
                {initialOf(alt)}
            </div>
        );
    }

    return (
        <img
            src={url}
            alt={alt}
            className={`${sizeClasses[size]} ${className} rounded-full object-cover shadow-md border-2 border-white`}
            onError={() => setImageError(true)}
        />
    );
}
