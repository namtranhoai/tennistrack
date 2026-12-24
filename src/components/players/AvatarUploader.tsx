import { tr } from '@/lib/i18n';
import { useState, useRef, ChangeEvent } from 'react';
import { Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { uploadAvatar } from '@/lib/db';
import { PlayerAvatar } from './PlayerAvatar';

interface AvatarUploaderProps {
    currentAvatarUrl: string | null;
    playerId?: number;
    onAvatarChange: (url: string | null) => void;
    playerName?: string;
}

const MAX_FILE_SIZE = 3 * 1024 * 1024; // 3MB
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/jpg'];

export function AvatarUploader({ currentAvatarUrl, playerId, onAvatarChange, playerName }: AvatarUploaderProps) {
    const [previewUrl, setPreviewUrl] = useState<string | null>(currentAvatarUrl);
    const [uploading, setUploading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const validateFile = (file: File): string | null => {
        if (!ALLOWED_TYPES.includes(file.type)) {
            return tr('Only JPEG and PNG images are allowed');
        }
        if (file.size > MAX_FILE_SIZE) {
            return tr('File size must be less than 3MB');
        }
        return null;
    };

    const handleFileSelect = async (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        setError(null);

        // Validate file
        const validationError = validateFile(file);
        if (validationError) {
            setError(validationError);
            return;
        }

        // Show preview
        const reader = new FileReader();
        reader.onloadend = () => {
            setPreviewUrl(reader.result as string);
        };
        reader.readAsDataURL(file);

        // Upload to the server
        if (playerId) {
            await uploadToStorage(file, playerId);
        }
    };

    const uploadToStorage = async (file: File, _id: number) => {
        setUploading(true);
        setError(null);

        try {
            const publicUrl = await uploadAvatar(file);
            onAvatarChange(publicUrl);
        } catch (err: any) {
            setError(err.message || tr('Failed to upload image'));
            setPreviewUrl(currentAvatarUrl);
        } finally {
            setUploading(false);
        }
    };

    const handleRemove = () => {
        setPreviewUrl(null);
        onAvatarChange(null);
        if (fileInputRef.current) {
            fileInputRef.current.value = '';
        }
    };

    return (
        <div className="space-y-4">
            <label className="text-sm font-medium">{tr('Avatar')}</label>

            <div className="flex items-center space-x-4">
                <PlayerAvatar url={previewUrl} alt={playerName?.trim() || "?"} size="lg" />

                <div className="flex-1 space-y-2">
                    <div className="flex space-x-2">
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={uploading}
                        >
                            <Upload className="w-4 h-4 mr-2" />
                            {uploading ? tr('Uploading...') : tr('Upload Image')}
                        </Button>

                        {previewUrl && (
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={handleRemove}
                                disabled={uploading}
                            >
                                <X className="w-4 h-4 mr-2" />
                                {tr('Remove')}
                            </Button>
                        )}
                    </div>

                    <p className="text-xs text-muted-foreground">
                        {tr('JPEG or PNG, max 3MB')}
                    </p>

                    {error && (
                        <p className="text-xs text-red-600">{error}</p>
                    )}
                </div>
            </div>

            <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/jpg"
                onChange={handleFileSelect}
                className="hidden"
            />
        </div>
    );
}
