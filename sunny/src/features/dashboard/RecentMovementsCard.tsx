// "Ultimi movimenti" — solo desktop, nella colonna di destra della home: lo
// spazio orizzontale c'è e la domanda "cosa è successo di recente?" non merita
// un salto ai Movimenti. Su mobile la card non esiste (la home resta corta).
//
// Le ultime tre righe realizzate più, se c'è, la prossima programmata —
// smorzata, perché non è ancora successa.

import { useUiVersion } from '../../shared/providers/UiVersionProvider';
import { useMemo } from 'react';
import { Transaction, ownShare, TYPE_META } from '../../types';
import { isPending } from '../../shared/recurrence';
import { formatCurrency, formatDate } from '../../utils';
import { useSettings } from '../../shared/providers/settings';
import { localISO } from './categoryAnalytics';

interface Props {
  onOpenTransaction?: (transaction:Transaction)=>void;
  transactions: Transaction[];
  onSeeAll: () => void;
  now?: Date;
}

const REALIZED_ROWS = 3;

export function RecentMovementsCard({ transactions, onSeeAll, now, onOpenTransaction }: Props) {
  const ui3 = useUiVersion() === '3.0';
  const { getCat, getAcc } = useSettings();

  const rows = useMemo(() => {
    const todayISO = localISO(now ?? new Date());
    const realized: Transaction[] = [];
    const upcoming: Transaction[] = [];
    for (const t of transactions) {
      (isPending(t, todayISO) ? upcoming : realized).push(t);
    }
    realized.sort((a, b) => (a.date === b.date ? (b.createdAt ?? 0) - (a.createdAt ?? 0) : b.date.localeCompare(a.date)));
    upcoming.sort((a, b) => a.date.localeCompare(b.date));
    if (ui3) return realized.slice(0, 4).map(t => ({ t, pending: false }));
    const next = upcoming[0];
    return [
      ...realized.slice(0, next ? REALIZED_ROWS : REALIZED_ROWS + 1).map(t => ({ t, pending: false })),
      ...(next ? [{ t: next, pending: true }] : []),
    ];
  }, [transactions, now, ui3]);

  if (rows.length === 0) return ui3 ? <section className="glass-card rounded-[22px] p-[18px]"><div className="ui31-section-heading"><h2>Ultimi movimenti</h2><button type="button" onClick={onSeeAll}>Vedi tutti ›</button></div><p className="text-secondary">Nessun movimento registrato. Le date future sono nelle scadenze del mese.</p></section> : null;

  return (
    <section className="glass-card rounded-[22px] shadow-elev-1 px-[18px] pt-[18px] pb-2 animate-rise-in"
      style={{ animationDelay: '0.3s' }}>
      <div className="flex items-center justify-between mb-1">
        <h2 className="label-caps text-secondary">Ultimi movimenti</h2>
        <button type="button" onClick={onSeeAll} className="text-[12px] font-medium text-gold">
          Vedi tutti ›
        </button>
      </div>
      <ul>
        {rows.map(({ t, pending }, i) => {
          const cat = getCat(t.category);
          const outgoing = t.type === 'expense' || (t.type === 'investment' && (!ui3 || t.direction !== 'out'));
          const incoming = ui3 && (t.type === 'income' || t.type === 'refund' || (t.type === 'investment' && t.direction === 'out'));
          const content = <>
              <span className="w-8 h-8 rounded-[11px] flex items-center justify-center text-[14px] flex-none"
                style={{ backgroundColor: `${cat.color}26` }}>{cat.icon}</span>
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] text-primary truncate">{t.description || TYPE_META[t.type].label}</p>
                <p className="text-[11px] text-tertiary truncate">
                  {ui3 ? `${TYPE_META[t.type].label} · ` : ''}{pending ? 'Programmato · ' : ''}{formatDate(t.date)} · {getAcc(t.account).label}
                </p>
              </div>
              <span className={`balance-num text-[13.5px] font-semibold flex-none ${
                t.type === 'income' ? 'text-green' : t.type === 'investment' ? 'text-gold' : 'text-primary'}`}>
                {outgoing ? '−' : incoming ? '+' : ''}{formatCurrency(t.type === 'expense' ? ownShare(t) : t.amount)}
              </span>
</>;
          if(ui3 && onOpenTransaction) return <li key={t.id} className={i<rows.length-1?'border-b border-divider':''}>
            <button type="button" className="liquid-movement-row" onClick={()=>onOpenTransaction(t)}>{content}</button>
          </li>;
          return <li key={t.id} className={`flex items-center gap-2.5 py-3 ${i<rows.length-1?'border-b border-divider':''} ${pending?'opacity-[0.65]':''}`}>{content}</li>;
        })}
      </ul>
    </section>
  );
}
