import { ReactNode, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import { Link, useNavigate } from 'react-router-dom';
import { Transaction } from '../../types';
import { formatCurrency } from '../../utils';
import { useBudget } from '../../shared/hooks/useBudget';
import { useSettings } from '../../shared/providers/settings';
import { calculateMonthlyPlan, usePlanCalendar } from '../budget/useMonthlyPlan';
import { monthKeyOf, prevMonthKey } from '../budget/monthlyBudget';
import { TodayPriorities } from './Ui31TodaySummary';
import { RecentMovementsCard } from './RecentMovementsCard';
import { BalanceTimeline, TimelinePeriod } from './BalanceTimeline';
import { buildRecentWealthHistory } from './wealthAnalytics';
import { computeAvailableCash } from '../wealth/availableCash';
import { todayRomeISO } from '../../shared/romeDate';
import './ui31-today.css';
interface Props {
  balanceKnown?:boolean;
  transactionsLoading?:boolean;transactionsError?:string|null;rawTransactions?:Transaction[];user?:User;userId?:string;greeting?:string;transactions:Transaction[];projected?:Transaction[];liquidity:number;netWorth:number;
  priority?:ReactNode;additionalPriorities?:ReactNode;additionalPriorityCount?:number;
  onEditTransaction?:(transaction:Transaction)=>void;onImportCSV:()=>void;
}
export function Ui31Today(p:Props) {
  const now=usePlanCalendar(),navigate=useNavigate(),settings=useSettings(),store=useBudget(p.user??null);
  const month=monthKeyOf(now),plan=store.budgetHistory.find(b=>b.month===month)??null;
  const view=calculateMonthlyPlan(month,now,settings.enableBudget?plan:null,p.rawTransactions??p.transactions,settings.categories,store.budgetHistory);
  const [period, setPeriod] = useState<TimelinePeriod>('1m');
  const today = todayRomeISO(now);
  const transactions = p.rawTransactions ?? p.transactions;
  const points = useMemo(() => {
    const currentDate = new Date(today + 'T12:00:00');
    return buildRecentWealthHistory(p.transactions, settings.accounts, settings.categories, period, currentDate)
      .map(point => ({
        date: point.date,
        value: computeAvailableCash({
          transactions, accounts: settings.accounts, reserve: settings.cashReserve ?? 0, horizon: 'eom',
          now: new Date(point.date + 'T12:00:00'), liquidity: point.date === today ? p.liquidity : point.liquidity,
        }).available,
      }));
  }, [p.transactions, p.liquidity, settings.accounts, settings.categories, settings.cashReserve, period, today, transactions]);
  const hasAccounts=settings.accounts.length>0;
  if(p.transactionsLoading||p.transactionsError||settings.settingsLoaded===false)return <div className="ui31-today"><header className="ui31-today-heading"><h1>Oggi</h1><p>{now.toLocaleDateString('it-IT',{day:'numeric',month:'long'})}</p></header>
    {p.transactionsError?<section className="ui31-month-summary" role="alert"><h2>Sintesi non disponibile</h2><p>I movimenti non sono affidabili al momento: {p.transactionsError}. Nessun saldo o margine viene presunto.</p><button onClick={()=>window.location.reload()}>Ricarica dati</button></section>:<section className="ui31-month-summary" role="status" aria-busy="true"><h2>Il tuo mese</h2><p>Caricamento dei movimenti…</p></section>}
  </div>;
  return <div className="ui31-today">
    <h1 className="sr-only">Oggi</h1>
    {!hasAccounts ? <section className="ui31-month-summary"><h2>Aggiungi il tuo primo conto</h2><Link className="ui31-primary-link" to="/settings?section=accounts">Aggiungi un conto <span aria-hidden="true">›</span></Link><button onClick={p.onImportCSV}>Importa CSV</button></section>
      : p.balanceKnown === false ? <section className="ui31-month-summary"><h2>Liquidità libera</h2><p>Saldo iniziale non indicato</p><Link to="/settings?section=accounts">Indica un saldo iniziale</Link></section>
      : <BalanceTimeline title="Liquidità libera" points={points} period={period} onPeriodChange={setPeriod}
          note="Saldo dei conti inclusi, al netto degli impegni fino a fine mese e della riserva. Lo storico è ricostruito dai dati attuali."/>}
    <div className="sunny-summary-tiles">
      <Link className="sunny-glass" to={`/budget?month=${month}`}><span>Margine del mese ›</span>
        <strong>{settings.enableBudget && !store.loading && !store.error && view.M !== null ? formatCurrency(view.M / 100) : '—'}</strong>
        <small>{view.M === null ? 'Apri il piano' : `${formatCurrency(view.C / 100)} programmati${store.fromCache ? ' · cache' : ''}`}</small>
      </Link>
      <Link className="sunny-glass" to="/wealth"><span>Patrimonio ›</span><strong>{p.balanceKnown ? formatCurrency(p.netWorth) : '—'}</strong><small>Liquidità e investimenti</small></Link>
    </div>
    <div className="ui31-today-recent"><RecentMovementsCard transactions={p.transactions} now={now} onSeeAll={()=>navigate('/transactions')} onOpenTransaction={p.onEditTransaction}/></div>
    <TodayPriorities first={p.priority} additional={p.additionalPriorities} additionalCount={p.additionalPriorityCount}/>
    <footer className="ui31-today-footer"><Link to={`/budget?view=due&month=${month}`}>Scadenze del mese</Link><Link to={`/recap/${prevMonthKey(month)}`}>Riepilogo del mese scorso</Link></footer>
  </div>;
}
