import type { CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PageToolbar } from '../../shared/components/PageToolbar';
import { accountDelta } from '../../shared/financialFlow';
import { isPending } from '../../shared/recurrence';
import { useTodayRomeISO } from '../../shared/hooks/useTodayRomeISO';
import { useSettings } from '../../shared/providers/settings';
import { Transaction, TYPE_META } from '../../types';
import { formatCurrency, formatDateFull } from '../../utils';

const percentage = new Intl.NumberFormat('it-IT', { style: 'percent', maximumFractionDigits: 1 });

export function LiquidityScreen({ transactions, balances, deferred, liquidity, loading, error, onOpenMovement }: {
  transactions: Transaction[];
  balances: Record<string, number>;
  deferred: Record<string, number>;
  liquidity: number;
  loading: boolean;
  error: string | null;
  onOpenMovement: (transaction: Transaction) => void;
}) {
  const { accounts, getAcc, settingsLoaded } = useSettings();
  const today = useTodayRomeISO();
  const [query] = useSearchParams();
  const ids = [...new Set([...accounts.map(account => account.id), ...Object.keys(balances)])];
  const rows = ids.filter(id => !getAcc(id).excludeFromNetWorth).map(id => ({
    account: getAcc(id), id, balance: ((balances[id] ?? 0) - (deferred[id] ?? 0)),
  })).sort((a, b) => b.balance - a.balance);
  const selected = rows.find(row => row.id === query.get('account'));
  const share = (balance: number) => liquidity > 0 ? percentage.format(balance / liquidity) : '—';
  const recent = selected && transactions
    .filter(t => !t.recurring && !t.projected && !isPending(t, today) && (t.account === selected.id || t.toAccount === selected.id))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, 5);

  return <div className="sunny-wealth-drill">
    <PageToolbar title={selected?.account.label ?? 'Liquidità'} backTo={selected ? '/liquidity' : '/wealth'}/>
    <Link className="sunny-back" to={selected ? '/liquidity' : '/wealth'}>‹ {selected ? 'Liquidità' : 'Patrimonio'}</Link>
    {error ? <p role="alert">{error}</p> : loading || settingsLoaded === false ? <p role="status">Caricamento dei saldi…</p> : <>
      <h1>{selected?.account.label ?? 'Liquidità'}</h1>
      <p className="sunny-balance balance-num">{formatCurrency(selected?.balance ?? liquidity)}</p>
      <p className="sunny-caption">{selected ? `Saldo del conto · ${share(selected.balance)} della liquidità` : 'Saldo totale dei conti inclusi'}</p>
      <section className="sunny-allocation">
        <h2>{selected ? 'Ultimi movimenti' : 'Conti'}</h2>
        {selected ? recent?.length ? recent.map(t => <button key={t.id} type="button" className="sunny-allocation-row" onClick={() => onOpenMovement(t)}>
          <span><strong>{t.description || TYPE_META[t.type].label}</strong><small>{formatDateFull(t.date)}</small></span>
          <strong>{formatCurrency(accountDelta(t, selected.id), { sign: true })}</strong>
        </button>) : <p>Nessun movimento registrato su questo conto.</p> : rows.length ? rows.map(row =>
          <Link key={row.id} className="sunny-allocation-row" to={`/liquidity?${new URLSearchParams({ account: row.id })}`}>
            <span><strong>{row.account.icon} {row.account.label}</strong><small>{formatCurrency(row.balance)}</small></span>
            <span className="sunny-ring-cell">{share(row.balance)}{liquidity > 0 && row.balance >= 0 && <span className="sunny-category-ring" aria-hidden="true"
              style={{ '--registered': `${Math.min(100, row.balance / liquidity * 100)}%`, '--committed': `${Math.min(100, row.balance / liquidity * 100)}%` } as CSSProperties}/>} ›</span>
          </Link>) : <p>Nessun conto incluso.</p>}
      </section>
      {selected && <Link className="sunny-glass sunny-account-link" to={`/transactions?${new URLSearchParams({ account: selected.id })}`}>Vedi tutti i movimenti ›</Link>}
      {!selected && <Link className="sunny-back" to="/account-balance">Analisi dei saldi per conto ›</Link>}
    </>}
  </div>;
}
