import { useTodayRomeISO } from '../../shared/hooks/useTodayRomeISO';
// Home "Oggi" — redesign 2.0.0.
//
// La home risponde a UNA domanda: "quanto posso spendere?". Da qui la sequenza
// dei blocchi: liquidità libera → patrimonio → ritmo del mese → dove vanno i
// soldi → prossima mossa. Tutto il resto è uscito:
//
//   TrendChart, AIDigestCard, InsightTicker, le 4 MonthStatCard → via
//   AccountsCard, InvestmentSummaryCard, CategoryCard              → dettaglio,
//     raggiungibile dalle due righe di navigazione della card Patrimonio
//     (/account-balance e /investments) e dal link "Tutte" delle uscite.
//
// Desktop: due colonne INDIPENDENTI in altezza (come già faceva la vecchia
// dashboard) — a sinistra hero + Ritmo|Torta, a destra 352px con patrimonio,
// prossima mossa e ultimi movimenti.
import type { User } from 'firebase/auth';
import { Ui31Today } from './Ui31Today';
import { useUiVersion } from '../../shared/providers/UiVersionProvider';
import { buildMonthRhythm } from './monthRhythm';
import { AccountBalanceLineChart } from './AccountBalanceLineChart';
import { formatCurrency } from '../../utils';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Transaction, ownShare } from '../../types';
import { monthContext } from '../../utils';
import { FlowBreakdown, aggregateFlow } from '../../shared/financialFlow';
import { useSettings } from '../../shared/providers/settings';
import { buildInsights } from '../insights/insightsEngine';
import { isPending } from '../../shared/recurrence';
import { computeAvailableCash } from '../wealth/availableCash';
import { buildWealthHistory } from './wealthAnalytics';
import { localISO } from './categoryAnalytics';
import { FreeCashHero } from './FreeCashHero';
import { NetWorthCard } from './NetWorthCard';
import { MonthRhythm } from './MonthRhythmCard';
import { MonthRhythmSheet } from './MonthRhythmSheet';
import { SpendingBreakdownCard } from './SpendingBreakdownCard';
import { NextMoveCard, pickNextMove } from './NextMoveCard';
import { RecentMovementsCard } from './RecentMovementsCard';
import { ReorderHomeSheet } from './ReorderHomeSheet';
import { HomeBlockId, resolveHomeOrder } from './homeOrder';
import { WrappedEntryCard } from '../wrapped/WrappedEntryCard';
import { isFeatureEnabled } from '../../shared/featureRollout';
import { hasRecordedAccountBalance } from '../../shared/accountBalanceAvailability';

interface Props {
  user?: User;
  rawTransactions?: Transaction[];
  transactionsLoading?: boolean;
  transactionsError?: string|null;
  paymentPriority?: React.ReactNode;
  hasPaymentPriority?: boolean;
  paymentPriorityCount?: number;
  onEditTransaction?: (transaction: Transaction) => void;
  greeting?: string;
  netWorth: number;
  liquidity: number;
  investmentTotal: number;
  investmentMarketTotal?: number;
  investmentValuationEnabled?: boolean;
  monthlyIncome: number;
  monthlyExpenses: number;
  monthlyInvestments: number;
  /** Unified cash flow of the current month (single source of truth). */
  monthlyFlow: FlowBreakdown;
  investmentByCategory: Record<string, number>;
  accountBalances: Record<string, number>;
  trend: { key: string; income: number; expense: number; invest: number }[];
  transactions: Transaction[];
  /** Occorrenze proiettate — servono al Wrapped per contare anche il programmato. */
  projected?: Transaction[];
  /** Uid: la card del Wrapped ricorda "più tardi" per utente, non per device. */
  userId?: string;
  portfolio?: { controvalore: number; versato: number };
  // The following props are kept for backward compat with the App.tsx call site
  // but are not used in this layout.
  savingsTarget: number;
  onSeeInsights: () => void;
  onSeeInvestments: () => void;
  onSeeCategories?: () => void;
  onSeeAccountBalance?: () => void;
  onAddExpense: () => void;
  onAddIncome: () => void;
  onImportCSV: () => void;
}

export function DashboardV2(p: Props) {
  const navigate = useNavigate();
  const ui3 = useUiVersion() === '3.0';
  const {
    enableInvestments, getCat, insightDepth, visibleCategories, accounts, categories, includeInvestments,
    cashReserve, homeOrder, saveHomeOrder,
  } = useSettings();

  const [reorderOpen, setReorderOpen] = useState(false);
  const [rhythmHistoryOpen, setRhythmHistoryOpen] = useState(false);
  // L'ordine salvato viene riconciliato con i blocchi che esistono davvero:
  // una preferenza vecchia non può far sparire un blocco nuovo.
  const order = useMemo(() => resolveHomeOrder(homeOrder), [homeOrder]);

  // Un solo `now` per tutto il render: hero, calendario e sparkline devono
  // riferirsi allo stesso istante, altrimenti a cavallo di mezzanotte
  // racconterebbero due giorni diversi.
  const todayISO = useTodayRomeISO();
  const now = useMemo(() => new Date(`${todayISO}T12:00:00`), [todayISO]);

  // ── Liquidità libera ───────────────────────────────────────────────────────
  //   liquidità − uscite già impegnate entro fine mese − deposito di sicurezza
  // Il deposito è il cuscinetto che l'utente ha deciso di non toccare
  // (Impostazioni → Deposito di sicurezza); vale 0 finché non lo imposta.
  // Il calcolo è puro e locale: nessun dato nuovo, nessuna chiamata in più.
  const cash = useMemo(
    () => computeAvailableCash({
      transactions: p.transactions, liquidity: p.liquidity, horizon: 'eom', reserve: cashReserve, now, accounts,
    }),
    [p.transactions, p.liquidity, cashReserve, now, accounts],
  );

  // Spese del mese per categoria — realizzate soltanto: i movimenti ancora
  // `isPending` sono previsioni e vivono nel calendario come "programmato".
  const currentMonthCategoryTotals = useMemo(() => {
    const ym = todayISO.slice(0, 7);
    const totals: Record<string, number> = {};
    for (const t of p.transactions) {
      if (t.type !== 'expense' || t.date.slice(0, 7) !== ym) continue;
      if (isPending(t, todayISO)) continue;
      totals[t.category] = (totals[t.category] ?? 0) + ownShare(t);
    }
    return totals;
  }, [p.transactions, now]);

  // ── Patrimonio: serie a 3 mesi per la sparkline + variazione ───────────────
  // Le liste COMPLETE (archiviati inclusi) sono la stessa sorgente da cui
  // useTransactions ricava netWorth: conti e categorie archiviati portano
  // ancora storico.
  const wealth = useMemo(() => {
    const points = buildWealthHistory(p.transactions, accounts, categories, '3m', { now });
    // `total` include SEMPRE gli investimenti; la home invece rispetta la
    // preferenza dell'utente, quindi la serie deve seguire lo stesso numero.
    const series = points.map(pt => (includeInvestments ? pt.total : pt.total - pt.investments));
    const first = series[0] ?? 0;
    const last = series[series.length - 1] ?? 0;
    const deltaPct = Math.abs(first) < 0.005 ? null : Math.round(((last - first) / Math.abs(first)) * 1000) / 10;
    return { series, deltaPct };
  }, [p.transactions, accounts, categories, includeInvestments, now]);

  const insights = useMemo(() =>
    buildInsights({
      transactions: p.transactions,
      monthlyIncome: p.monthlyIncome,
      monthlyExpenses: p.monthlyExpenses,
      monthlyInvestments: p.monthlyInvestments,
      getCat,
      depth: insightDepth,
      forecastExpenseCategories: visibleCategories.filter(c => c.kind === 'expense'),
      portfolio: p.portfolio,
    }),
  [p.transactions, p.monthlyIncome, p.monthlyExpenses, p.monthlyInvestments, getCat, insightDepth, visibleCategories, p.portfolio]);

  const nextMove = useMemo(() => pickNextMove(insights, ui3), [insights, ui3]);

  // The hero's income/investment figures follow movement dates, whereas
  // liquidity and available cash follow the card's actual bank payment.
  const deferredMonth = p.transactions.filter(t=>t.date.slice(0,7)===todayISO.slice(0,7) && !isPending(t,todayISO));
  const flow = deferredMonth.some(t=>t.cashDelta !== undefined)
    ? aggregateFlow(deferredMonth.map(({cashDelta:_cash,...t})=>t)) : p.monthlyFlow;

  const openCategories = ui3 ? ()=>navigate('/category-spending',{state:{currentPeriod:true}}) : p.onSeeCategories ?? (() => navigate('/category-spending'));

  const hero = (
    <FreeCashHero
      onOpenAccounts={() => navigate('/account-balance',{state:{currentPeriod:true,includedAccounts:true}})}
      period={new Intl.DateTimeFormat('it-IT',{month:'long',year:'numeric'}).format(now)}
      freeCash={cash.available} liquidity={p.liquidity} committed={cash.committed}
      reserve={cash.reserve}
      income={flow.cashIn - flow.refundsReceived} expenses={p.monthlyExpenses} invested={flow.investedFromAccounts}
      showInvested={enableInvestments}
      onOpenIncome={() => navigate('/income',ui3?{state:{currentPeriod:true}}:undefined)}
      onOpenExpenses={openCategories}
      onOpenInvested={enableInvestments ? p.onSeeInvestments : undefined}
    />
  );

  const netWorthCard = (
    <NetWorthCard
      netWorth={p.netWorth}
      series={p.investmentValuationEnabled?[]:wealth.series}
      deltaPct={p.investmentValuationEnabled?null:wealth.deltaPct}
      onOpenHistory={() => navigate('/wealth-history')}
      // Entrambe portano al tab Patrimonio: è lì che i due blocchi vivono
      // ora, uno sopra l'altro.
      rows={[
        {
          icon: '🏦', color: '#6FA8DC', label: 'Saldo per conto', value: p.liquidity,
          onClick: () => navigate('/wealth'),
        },
        ...(enableInvestments ? [{
          icon: '📊', color: '#E6B95C', label: p.investmentValuationEnabled?'Controvalore investimenti':'Investimenti per categoria',
          value: p.investmentValuationEnabled?(p.investmentMarketTotal??p.investmentTotal):p.investmentTotal, gold: true, onClick: () => navigate('/wealth'),
        }] : []),
      ]}
    />
  );

  const rhythm = (
    <div className="animate-rise-in" style={{ animationDelay: '0.12s' }}>
      <MonthRhythm
        transactions={p.transactions}
        scheduled={cash.committedItems}
        now={now}
        onSelectDay={iso => navigate(`/transactions?date=${iso}`)}
        onOpenHistory={() => setRhythmHistoryOpen(true)}
      />
    </div>
  );

  const breakdown = (
    <SpendingBreakdownCard categoryTotals={currentMonthCategoryTotals} onSeeAll={openCategories} onOpenCategory={id=>navigate('/category-spending',{state:{currentPeriod:true,category:id}})} />
  );

  // Il link agli impegni compare solo quando l'insight in evidenza parla di
  // un'uscita programmata: è lì che "e le altre?" è la domanda successiva.
  const showCommitmentsLink = nextMove?.category === 'forecast'
    && isFeatureEnabled('commitments', { uid: p.userId });
  const nextMoveCard = nextMove
    ? <NextMoveCard priorityCount={insights.filter(i=>i.urgent||i.category==='alert').length} insight={nextMove} onSeeAll={p.onSeeInsights}
        onSeeCommitments={showCommitmentsLink ? () => navigate('/commitments') : undefined} />
    : null;

  const blocks: Record<HomeBlockId, React.ReactNode> = {
    patrimonio: netWorthCard,
    ritmo: rhythm,
    uscite: breakdown,
    mossa: nextMoveCard,
  };

  if (ui3) {
    const upcoming = cash.committedItems.filter(item=>item.date>=localISO(now)&&(new Date(item.date+'T12:00:00').getTime()-now.getTime())/86400000<=7).sort((a,b)=>a.date.localeCompare(b.date));
    const risks=insights.filter(i=>i.urgent||i.category==='alert');
    const canSeeDue=isFeatureEnabled('commitments',{uid:p.userId});
    const firstDue=!p.hasPaymentPriority&&!nextMoveCard&&canSeeDue?upcoming[0]:null;
    const priority=p.hasPaymentPriority?p.paymentPriority:nextMoveCard??(firstDue?<section className="liquid-priority"><p className="liquid-eyebrow">Prossima scadenza</p><button onClick={()=>navigate(`/budget?view=due&month=${localISO(now).slice(0,7)}`)}>{firstDue.description||'Uscita programmata'} · {formatCurrency(firstDue.amount)}<span>{firstDue.date.split('-').reverse().join('/')} · Apri scadenze ›</span></button></section>:null);
    const otherRisks=p.hasPaymentPriority?risks:risks.filter(r=>r!==nextMove);
    const otherDue=canSeeDue?upcoming.filter(item=>item!==firstDue):[];
    const additional=<>
      {otherRisks.length>0&&<section><h3>Analisi da rivedere</h3>{otherRisks.map((risk,i)=><button key={i} onClick={p.onSeeInsights}>{risk.title}<span>Vedi motivazione ›</span></button>)}</section>}
      {otherDue.length>0&&<section><h3>Scadenze entro 7 giorni</h3>{otherDue.map((item,i)=><button key={i} onClick={()=>navigate(`/budget?view=due&month=${localISO(now).slice(0,7)}`)}>{item.description||'Uscita programmata'} · {formatCurrency(item.amount)}<span>{item.date.split('-').reverse().join('/')} · Apri scadenze ›</span></button>)}</section>}
    </>;
    return <Ui31Today user={p.user} userId={p.userId} greeting={p.greeting} rawTransactions={p.rawTransactions} transactionsLoading={p.transactionsLoading} transactionsError={p.transactionsError} transactions={p.transactions} projected={p.projected} balanceKnown={hasRecordedAccountBalance(accounts,p.accountBalances)}
      liquidity={p.liquidity} priority={priority} additionalPriorities={additional} additionalPriorityCount={otherRisks.length+otherDue.length}
      onEditTransaction={p.onEditTransaction} onImportCSV={p.onImportCSV}/>;
  }

  return (
    <div className="ui-home pb-32 md:pb-6">
      {/* Desktop: riga di testa con saluto + scorciatoia al riepilogo.
          Su mobile il contesto ("Agosto · giorno 24 di 31") sta nell'header. */}
      {p.greeting && (
        <div className="ui-home-greeting hidden md:flex items-end justify-between gap-5 mb-5">
          <div>
            <p className="text-xl font-semibold text-primary tracking-[-0.02em]">{p.greeting}</p>
            <p className="mt-1 text-[13px] text-secondary">{monthContext(now)}</p>
          </div>
          <button type="button" onClick={() => navigate(`/recap/${previousMonthKey(now)}`)}
            className="glass-card rounded-xl px-3.5 py-2.5 text-[12.5px] font-medium text-secondary hover:text-primary transition-colors">
            Riepilogo di {previousMonthLabel(now)}
          </button>
        </div>
      )}

      {/* Mobile: colonna unica, nell'ordine scelto dall'utente. Desktop: due
          colonne indipendenti in altezza, ordine fisso — lì i blocchi stanno
          già affiancati e riordinarli non risolverebbe niente. */}
      <div className="ui-home-layout flex flex-col wide:flex-row gap-3.5 md:gap-4 ultra:gap-6 wide:items-start">
        <div className="ui-home-primary flex flex-col gap-3.5 md:gap-4 wide:flex-1 wide:min-w-0">
          {p.userId && (
            <div data-liquid-preserve style={{display:'contents'}}><WrappedEntryCard
              transactions={p.transactions} projected={p.projected ?? []}
              userId={p.userId} onOpen={y => navigate(`/wrapped/${y}`)} /></div>
          )}
          {hero}

          {/* Telefono: i blocchi nell'ordine preferito. */}
          <div className="ui-home-personal contents md:hidden">
            {order.map(id => <div key={id} className="md:hidden">{blocks[id]}</div>)}
          </div>

          {/* Desktop: ritmo e torta affiancati, come da design. */}
          <div className="ui-home-charts hidden md:flex flex-col lg:flex-row gap-3.5 lg:gap-4 lg:items-start">
            <div className="lg:flex-1 lg:min-w-0">{rhythm}</div>
            <div className="lg:flex-1 lg:min-w-0">{breakdown}</div>
          </div>
        </div>

        <div className="ui-home-support hidden md:flex md:flex-col md:gap-4 wide:w-[352px] ultra:w-[384px] wide:flex-none">
          {netWorthCard}
          {nextMoveCard}
          <RecentMovementsCard
            transactions={p.transactions} now={now}
            onSeeAll={() => navigate('/transactions')}
          />
        </div>
      </div>

      {/* Solo telefono: su desktop l'ordine è fisso, quindi il pulsante non c'è. */}
      <div className="ui-home-reorder md:hidden flex justify-center pt-5">
        <button type="button" onClick={() => setReorderOpen(true)}
          className="flex items-center gap-1.5 glass-card rounded-full px-3.5 py-2 text-[12px] font-medium text-secondary active:scale-[0.97] transition-transform">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 6h13M8 12h13M8 18h13M3 6l1.5 1.5L3 9M3 15l1.5 1.5L3 18" />
          </svg>
          Riordina
        </button>
      </div>

      <ReorderHomeSheet open={reorderOpen} order={order}
        onSave={next => saveHomeOrder(next)} onClose={() => setReorderOpen(false)} />

      <MonthRhythmSheet open={rhythmHistoryOpen} transactions={p.transactions}
        scheduled={cash.committedItems} now={now}
        onClose={() => setRhythmHistoryOpen(false)}
        onSelectDay={iso => navigate(`/transactions?date=${iso}`)} />
    </div>
  );
}

const previousMonth = (now: Date) => new Date(now.getFullYear(), now.getMonth() - 1, 1);

function previousMonthKey(now: Date): string {
  const d = previousMonth(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function previousMonthLabel(now: Date): string {
  return new Intl.DateTimeFormat('it-IT', { month: 'long' }).format(previousMonth(now));
}
