import { tr } from '@/lib/i18n';
import { useForm } from 'react-hook-form';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AvatarUploader } from './AvatarUploader';

interface PlayerFormProps {
    onSubmit: (data: any) => void;
    onCancel: () => void;
    isSubmitting: boolean;
    initialData?: any;
}

export function PlayerForm({ onSubmit, onCancel, isSubmitting, initialData }: PlayerFormProps) {
    const [avatarUrl, setAvatarUrl] = useState<string | null>(initialData?.avatar_url || null);

    const { register, handleSubmit } = useForm({
        defaultValues: initialData || {
            full_name: '',
            gender: '',
            birth_date: '',
            dominant_hand: '',
            backhand_type: '',
            level: '',
            notes: ''
        }
    });

    const handleFormSubmit = (data: any) => {
        // Convert empty strings to null for optional fields
        const cleanedData = {
            ...data,
            avatar_url: avatarUrl,
            birth_date: data.birth_date || null,
            gender: data.gender || null,
            dominant_hand: data.dominant_hand || null,
            backhand_type: data.backhand_type || null,
            level: data.level || null,
            notes: data.notes || null,
        };
        onSubmit(cleanedData);
    };

    return (
        <form onSubmit={handleSubmit(handleFormSubmit)} className="space-y-4">
            <AvatarUploader
                currentAvatarUrl={avatarUrl}
                playerId={initialData?.player_id}
                onAvatarChange={setAvatarUrl}
                playerName={initialData?.full_name}
            />

            <div className="space-y-2">
                <label className="text-sm font-medium">{tr('Full Name')}</label>
                <Input {...register('full_name', { required: true })} placeholder={tr('John Doe')} />
            </div>

            <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                    <label className="text-sm font-medium">{tr('Gender')}</label>
                    <select {...register('gender')} className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
                        <option value="">{tr('Select...')}</option>
                        <option value="male">{tr('Male')}</option>
                        <option value="female">{tr('Female')}</option>
                    </select>
                </div>
                <div className="space-y-2">
                    <label className="text-sm font-medium">{tr('Birth Date')}</label>
                    <Input type="date" {...register('birth_date')} />
                </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                    <label className="text-sm font-medium">{tr('Dominant Hand')}</label>
                    <select {...register('dominant_hand')} className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
                        <option value="">{tr('Select...')}</option>
                        <option value="right">{tr('Right')}</option>
                        <option value="left">{tr('Left')}</option>
                    </select>
                </div>
                <div className="space-y-2">
                    <label className="text-sm font-medium">{tr('Backhand')}</label>
                    <select {...register('backhand_type')} className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
                        <option value="">{tr('Select...')}</option>
                        <option value="one-hand">{tr('One-Handed')}</option>
                        <option value="two-hand">{tr('Two-Handed')}</option>
                    </select>
                </div>
            </div>

            <div className="space-y-2">
                <label className="text-sm font-medium">{tr('Level')}</label>
                <Input {...register('level')} placeholder={tr('e.g. 4.0, Pro, Junior')} />
            </div>

            <div className="space-y-2">
                <label className="text-sm font-medium">{tr('Notes')}</label>
                <textarea
                    {...register('notes')}
                    className="flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                    placeholder={tr('Additional notes...')}
                />
            </div>

            <div className="flex justify-end space-x-2 pt-4">
                <Button type="button" variant="outline" onClick={onCancel}>{tr('Cancel')}</Button>
                <Button type="submit" disabled={isSubmitting}>
                    {isSubmitting ? tr('Saving...') : tr('Save Player')}
                </Button>
            </div>
        </form>
    );
}
