import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs))
}

/**
 * Parse a "YYYY-MM-DD" date as a local calendar day. `new Date('2026-12-09')`
 * is midnight UTC, which shows as the previous day west of UTC.
 */
export function parseLocalDate(value: string): Date {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value);
}

/** A stored timestamp as the local value of a datetime-local input ('' when empty). */
export function toLocalInput(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

/** The local time typed in a datetime-local input as a timestamp to store (null when empty). */
export function fromLocalInput(value: string | null | undefined): string | null {
    return value?.trim() ? new Date(value).toISOString() : null;
}
