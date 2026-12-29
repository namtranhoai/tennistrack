import { tr } from '@/lib/i18n';
import { Link } from 'react-router-dom';
import { ChevronRight, Wallet } from 'lucide-react';
import { useFund } from '@/hooks/useFund';
import { formatMoney } from '@/lib/money';

/** On the dashboard: what you still have to pay to the club. Hidden when that is nothing. */
export function FundDueCard() {
    const { data } = useFund();
    const owed = data?.dues.filter(d => d.mine && !d.mine.paid_on) ?? [];
    if (!owed.length) return null;
    return (
        <Link to="/dashboard/fund" className="flex items-center gap-3 rounded-xl border bg-white p-4 shadow-sm hover:bg-gray-50">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-amber-100 text-amber-800"><Wallet className="h-5 w-5" /></span>
            <span className="min-w-0 flex-1">
                <span className="block font-semibold">{tr('To pay to the club: {amount}', { amount: formatMoney(owed.reduce((sum, d) => sum + d.mine!.amount_cents, 0)) })}</span>
                <span className="block break-words text-sm text-muted-foreground">{owed.map(d => d.title).join(', ')}</span>
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-gray-400" />
        </Link>
    );
}
