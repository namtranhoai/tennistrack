import { Input } from '@/components/ui/input';

interface StatNumberFieldProps {
    label: string;
    value: number;
    /** Receives the raw input text; the form decides how to parse it. */
    onChange: (value: string) => void;
    step?: string;
}

/** A labelled, non-negative number input used by the set stats forms. */
export default function StatNumberField({ label, value, onChange, step }: StatNumberFieldProps) {
    return (
        <div>
            <label className="text-sm text-muted-foreground">{label}</label>
            <Input
                type="number"
                min="0"
                step={step}
                value={value}
                onChange={(e) => onChange(e.target.value)}
            />
        </div>
    );
}
