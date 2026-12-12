import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { reportPageView } from '@/services/activityService';

/** Reports each page the visitor opens (signed in or not) to the activity log. */
export default function ActivityTracker() {
    const { pathname } = useLocation();
    const last = useRef<string | null>(null);

    useEffect(() => {
        // StrictMode runs effects twice in development: report a path once.
        if (last.current === pathname) return;
        last.current = pathname;
        reportPageView(pathname);
    }, [pathname]);

    return null;
}
