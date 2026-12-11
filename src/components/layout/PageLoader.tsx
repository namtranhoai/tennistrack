interface PageLoaderProps {
    /** Cover the whole screen (used before the app layout has rendered). */
    fullScreen?: boolean;
}

/** Fallback shown while a lazily loaded page's code is downloading. */
export default function PageLoader({ fullScreen = false }: PageLoaderProps) {
    if (fullScreen) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[#132d24] to-[#1a3d32]">
                <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-white"></div>
            </div>
        );
    }
    return (
        <div className="flex items-center justify-center py-16">
            <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-[#132d24]"></div>
        </div>
    );
}
