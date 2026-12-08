import { useUiVersion } from '../shared/providers/UiVersionProvider';
import { lazy, Suspense, useMemo, useState } from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { useSettings } from '../shared/providers/settings';
import { useTransactions } from '../shared/hooks/useTransactions';
import { useBudget } from '../shared/hooks/useBudget';
import { WrappedPlanLink } from '../features/wrapped/WrappedEntryCard';
import { isAdminUser } from '../shared/featureFlags';
import { isFeatureEnabled } from '../shared/featureRollout';
import { isForecastV4EnabledForUser } from '../features/forecast/forecastFeatureGate';
import { DashboardV2 } from '../features/dashboard/DashboardV2';
import { BudgetDisabled } from '../features/budget/BudgetDisabled';
import { applyMonthlyBudgetEdit, initMonthlyBudget } from '../features/budget/monthlyBudget';
import { revisionOf } from '../features/budget/monthlyBudgetStore';
import type { useTransactionEditing } from './useTransactionEditing';
import type { ApplePayPendingPayment, Transaction } from '../types';
import { MovementDetail } from '../features/transactions/MovementDetail';
import { isCreditCardSettlement } from '../../../functions/src/domain/creditCards';
import { ApplePayPendingCard } from '../features/applePay/ApplePayPendingCard';

// Non-essential screens load on demand: the home renders immediately while the
// rest of the bundle stays out of the critical path.
const LiquidityScreen = lazy(() => import('../features/wealth/LiquidityScreen').then(m => ({ default: m.LiquidityScreen })));
const InvestmentsScreen = lazy(() => import('../features/dashboard/InvestmentsScreen').then(m => ({ default: m.InvestmentsScreen })));
const CategorySpendingScreen = lazy(() => import('../features/dashboard/CategorySpendingScreen').then(m => ({ default: m.CategorySpendingScreen })));
const IncomeScreen = lazy(() => import('../features/dashboard/IncomeScreen').then(m => ({ default: m.IncomeScreen })));
const AccountBalanceScreen = lazy(() => import('../features/dashboard/AccountBalanceScreen').then(m => ({ default: m.AccountBalanceScreen })));
const WealthHistoryScreen = lazy(() => import('../features/dashboard/WealthHistoryScreen').then(m => ({ default: m.WealthHistoryScreen })));
const MonthlyRecapScreen = lazy(() => import('../features/recap/MonthlyRecapScreen').then(m => ({ default: m.MonthlyRecapScreen })));
const InsightsScreenV2 = lazy(() => import('../features/insights/InsightsScreenV2').then(m => ({ default: m.InsightsScreenV2 })));
const BudgetScreenV2 = lazy(() => import('../features/budget/BudgetScreenV2').then(m => ({ default: m.BudgetScreenV2 })));
const Ui31MonthScreen = lazy(() => import('../features/budget/Ui31MonthScreen').then(m => ({ default: m.Ui31MonthScreen })));
const TransactionList = lazy(() => import('../features/transactions/TransactionList').then(m => ({ default: m.TransactionList })));
const SettingsScreen = lazy(() => import('../features/settings/SettingsScreen').then(m => ({ default: m.SettingsScreen })));
const AICoachScreen = lazy(() => import('../features/aiCoach/AICoachScreen').then(m => ({ default: m.AICoachScreen })));
const ForecastV3Screen = lazy(() => import('../features/forecast/ForecastV3Screen').then(m => ({ default: m.ForecastV3Screen })));
const MetricsScreen = lazy(() => import('../features/metrics/MetricsScreen').then(m => ({ default: m.MetricsScreen })));
const WealthScreen = lazy(() => import('../features/wealth/WealthScreen').then(m => ({ default: m.WealthScreen })));
const WealthV2Screen = lazy(() => import('../features/wealth/WealthV2Screen').then(m => ({ default: m.WealthV2Screen })));
const CommitmentsScreen = lazy(() => import('../features/wealth/CommitmentsScreen').then(m => ({ default: m.CommitmentsScreen })));
const MonthlyPlanScreen = lazy(() => import('../features/budget/MonthlyPlanScreen').then(m => ({ default: m.MonthlyPlanScreen })));
const WrappedScreen = lazy(() => import('../features/wrapped/WrappedScreen').then(m => ({ default: m.WrappedScreen })));

/**
 * Larghezze massime desktop (README parte 2, B1).
 *
 * Fino a ora su desktop il contenuto era il layout mobile allargato: le card
 * si stiravano fino a 1400px e una riga finiva con descrizione e importo agli
 * antipodi dello schermo. Ogni schermata ha ora un tetto, e il contenuto resta
 * centrato: sotto `md` non cambia niente.
 *
 * I numeri non sono arbitrari — seguono cosa contiene la schermata: la home ha
 * due colonne piene, le liste stanno strette per restare leggibili, le
 * impostazioni sono la più stretta di tutte perché sono righe di testo.
 */
const W = {
  home:     'ui-page-home wide:max-w-[1360px]',
  wide:     'ui-page-wide wide:max-w-[1200px]',   // Patrimonio, Piano, Investimenti
  list:     'ui-page-list wide:max-w-[1100px]',   // Movimenti, Consigli, analisi, AI Coach
  reading:  'ui-page-reading wide:max-w-[1040px]',   // Riepilogo mensile, Impegni
  admin:    'ui-page-admin wide:max-w-[1180px]',   // Previsione V4, Metriche
  settings: 'ui-page-settings wide:max-w-[900px]',
} as const;

/**
 * Contenitore di una rotta.
 *
 * Da `md` il contenuto è una colonna sola larga al massimo 720px — più larga
 * di così una riga di testo non si legge — e da `wide` si apre fino al tetto
 * della schermata, dove c'è spazio per due colonne.
 */
const page = (w: string) => `pt-4 md:pt-6 md:mx-auto md:max-w-[720px] ${w}`;

/** In-flow loading placeholder — no layout shift, no white screen. */
function RouteFallback() {
  return (
    <div className="pt-16 flex justify-center" role="status" aria-label="Caricamento">
      <span className="w-2 h-2 rounded-full bg-gold animate-pulse" />
    </div>
  );
}

interface AppRoutesProps {
  user: User;
  brand: string;
  tx: ReturnType<typeof useTransactions>;
  budget: ReturnType<typeof useBudget>;
  editing: ReturnType<typeof useTransactionEditing>;
  applePayPayments: ApplePayPendingPayment[];
  applePayLoading: boolean;
  applePayError: string | null;
  onReviewApplePay: (payment: ApplePayPendingPayment) => void;
  onIgnoreApplePay: (id: string) => Promise<void>;
  onLogOut: () => void;
  onDeleteAccount: () => Promise<void>;
  onImport: () => void;
}

export function AppRoutes({ user, brand, tx, budget, editing, applePayPayments, applePayLoading, applePayError, onReviewApplePay, onIgnoreApplePay, onLogOut, onDeleteAccount, onImport }: AppRoutesProps) {
  const navigate = useNavigate();
  const location=useLocation();
  const ui3=useUiVersion()==='3.0';
  const {
    visibleCategories, visibleAccounts, categories, includeInvestments,
    enableInvestments, enableBudget, aiEnabled, insightDepth,
  } = useSettings();

  const [selection, setSelection] = useState<{ id: string; location: string } | null>(null);
  const movement = ui3 && selection?.location === location.key ? tx.transactions.find(t => t.id === selection.id) : undefined;
  const openMovement = (transaction: Transaction) => {
    if (!ui3 || transaction.projected || transaction.recurring || transaction.seriesId || isCreditCardSettlement(transaction)) {
      editing.openEdit(transaction);
    } else {
      setSelection({ id: transaction.id, location: location.key });
    }
  };
  const actOnMovement = (action: () => void) => {
    setSelection(null);
    requestAnimationFrame(action);
  };

  // Portfolio snapshot for the insight engine: paid-in capital (versato) and
  // current market value (controvalore = each investment category's currentValue,
  // falling back to the deposited capital when no market value is set).
  const portfolio = useMemo(() => {
    if (!enableInvestments || tx.investmentTotal <= 0 && tx.investmentMarketTotal <= 0) return undefined;
    let controvalore = 0;
    for (const c of categories) {
      if (c.kind !== 'investment') continue;
      controvalore += c.currentValue ?? tx.investmentByCategory[c.id] ?? 0;
    }
    return { controvalore, versato: tx.investmentTotal };
  }, [enableInvestments, categories, tx.investmentTotal, tx.investmentByCategory]);

  const applePayCard = (
    <ApplePayPendingCard
      payments={applePayPayments}
      loading={applePayLoading}
      error={applePayError}
      onReview={onReviewApplePay}
      onIgnore={onIgnoreApplePay}
    />
  );

  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/" element={
          <div className={`md:mx-auto md:max-w-[720px] ${W.home}`}>
          {!ui3 && applePayCard}
          <DashboardV2
            user={user} rawTransactions={tx.allTransactions} transactionsLoading={tx.loading} transactionsError={tx.error}
            paymentPriority={applePayCard} paymentPriorityCount={applePayPayments.length} hasPaymentPriority={applePayPayments.length>0 || !!applePayError}
            onEditTransaction={openMovement}
            greeting={brand}
            netWorth={tx.netWorth} liquidity={tx.liquidity} investmentTotal={tx.investmentTotal} investmentMarketTotal={tx.investmentMarketTotal} investmentValuationEnabled={tx.investmentValuationEnabled}
            monthlyIncome={tx.monthlyIncome} monthlyExpenses={tx.monthlyExpenses}
            monthlyInvestments={tx.monthlyInvestments}
            monthlyFlow={tx.monthlyFlow}
            investmentByCategory={tx.investmentByCategory}
            accountBalances={tx.accountBalances}
            trend={tx.trend} transactions={tx.transactions}
            userId={user.uid}
            portfolio={portfolio}
            savingsTarget={budget.budget.savingsTarget}
            onSeeInsights={() => navigate('/insights')}
            onSeeInvestments={() => navigate('/investments')}
            onSeeCategories={() => navigate('/category-spending')}
            onSeeAccountBalance={() => navigate('/account-balance')}
            onAddExpense={() => editing.openAddWithType('expense')}
            onAddIncome={() => editing.openAddWithType('income')}
            onImportCSV={onImport}
          />
          </div>
        } />
        {/* Tab Patrimonio — raccoglie saldo per conto e investimenti per
            categoria, che il redesign toglie dalla home. */}
        <Route path="/wealth" element={
          <div className={page(W.wide)}>
            <WealthScreen
              showAvailableCash={isFeatureEnabled('available_cash', user)}
              rawTransactions={tx.allTransactions} loading={tx.loading} error={tx.error}
              showCommitments={isFeatureEnabled('commitments', user)}
              transactions={tx.transactions}
              netWorth={tx.netWorth} liquidity={tx.liquidity} investmentTotal={tx.investmentTotal} investmentMarketTotal={tx.investmentMarketTotal} investmentValuationEnabled={tx.investmentValuationEnabled}
              accountBalances={tx.accountBalances}
              investmentByCategory={tx.investmentByCategory}
            />
          </div>
        } />
        <Route path="/liquidity" element={ui3 ? <div className={page(W.wide)}>
          <LiquidityScreen transactions={tx.transactions} liquidity={tx.liquidity} balances={tx.accountBalances}
            deferred={tx.creditCardBalances} loading={tx.loading} error={tx.error} onOpenMovement={openMovement}/>
        </div> : <Navigate to="/account-balance" replace />}/>
        <Route path="/investments" element={
          !enableInvestments ? <Navigate to="/" replace /> : (
            <div className={page(W.wide)}>
              <InvestmentsScreen
                investmentByCategory={tx.investmentByCategory}
                investmentTotal={tx.investmentTotal}
                monthlyInvestments={tx.monthlyInvestments}
                trend={tx.trend}
                transactions={tx.transactions}
                userId={ui3 ? user.uid : undefined} onAddTransactions={tx.addTransactions} accountBalances={ui3 ? tx.accountBalances : undefined} deferredBalances={ui3 ? tx.creditCardBalances : undefined}
              />
            </div>
          )
        } />
        <Route path="/insights" element={
          <div className={page(W.list)}>
            {/* isAdmin here only widens the INSIGHT SET (rolled out to everyone
                on 2026-06-16); it grants no data access. */}
            <InsightsScreenV2 user={user} transactions={tx.transactions}
              monthlyIncome={tx.monthlyIncome} monthlyExpenses={tx.monthlyExpenses}
              monthlyInvestments={tx.monthlyInvestments} portfolio={portfolio}
              isAdmin={true} budgets={budget.budget.categoryBudgets} />
          </div>
        } />
        <Route path="/budget" element={
          <div className={page(W.wide)}>
            <WrappedPlanLink userId={user.uid} admin={isAdminUser(user)} />
            {ui3 ? <Ui31MonthScreen user={user} transactions={tx.allTransactions} loading={tx.loading} error={tx.error} onAddScheduled={editing.openScheduledExpense} /> : enableBudget ? (
              <BudgetScreenV2
                user={user}
                transactions={tx.transactions}
                rawTransactions={tx.allTransactions}
                loading={tx.loading} error={tx.error}
                onAddScheduled={editing.openScheduledExpense}
                monthlyIncome={tx.monthlyIncome} monthlyExpenses={tx.monthlyExpenses}
                monthlyInvestments={tx.monthlyInvestments} categoryTotals={tx.categoryTotals}
              />
            ) : (
              <BudgetDisabled onActivate={() => navigate('/settings?section=generali')} />
            )}
          </div>
        } />
        <Route path="/transactions" element={
          <div className={page(W.list)}>
            {applePayCard}
            {/* Il titolo sta dentro la lista, nell'header da 56px insieme a
                ricerca e selezione multipla. */}
            <TransactionList key={ui3?location.key:undefined}
              transactions={tx.transactions} projected={editing.projected}
              onEdit={openMovement} onDelete={tx.deleteTransaction}
              onBulkUpdate={tx.updateTransactions} onBulkDelete={tx.deleteTransactions}
              onAdd={editing.openAdd}
              onRefund={editing.openSelectedRefund}
            />
          </div>
        } />
        <Route path="/settings/*" element={
          <div className={page(W.settings)}>
            <SettingsScreen onImport={onImport} user={user} transactions={tx.transactions}
              budgetExport={{ currentMonth: budget.currentMonth, current: budget.monthly, history: budget.budgetHistory, legacy: budget.budget }}
              onLogOut={onLogOut} onDeleteAll={tx.deleteAll} onDeleteAccount={onDeleteAccount} />
          </div>
        } />
        {aiEnabled && (
          <Route path="/ai-coach" element={
            <div className={page(W.list)}>
              <AICoachScreen user={user}
                transactions={tx.transactions} liquidity={tx.liquidity}
                savingsTarget={budget.budget.savingsTarget}
                onSetSavingsTarget={enableBudget ? budget.setSavingsTarget : undefined} />
            </div>
          } />
        )}
        <Route path="/income" element={
          <div className={page(W.list)}>
            <IncomeScreen transactions={tx.transactions} />
          </div>
        } />
        <Route path="/category-spending" element={
          <div className={page(W.list)}>
            <CategorySpendingScreen transactions={tx.transactions} categoryBudgets={budget.budget.categoryBudgets} />
          </div>
        } />
        <Route path="/account-balance" element={
          <div className={page(W.list)}>
            <AccountBalanceScreen transactions={tx.transactions} />
          </div>
        } />
        <Route path="/wealth-history" element={
          <div className={page(W.list)}>
            <WealthHistoryScreen transactions={tx.transactions} />
          </div>
        } />
        {/* Sunny Wrapped — overlay a schermo intero, quindi senza il padding
            delle altre rotte. La guardia della finestra (e l'eccezione admin)
            vive dentro la schermata, che rimanda alla home quando non è
            stagione: così anche un deep link vecchio finisce nel posto giusto. */}
        <Route path="/wrapped/:year" element={
          <WrappedScreen
            transactions={tx.transactions} projected={editing.projected}
            user={user} getArchivedGoal={year => {
              const target = budget.budgetHistory.find(plan => plan.month === `${year}-01`)?.wrappedSavingsTarget;
              return typeof target === 'number' && Number.isFinite(target) && target >= 0 ? target : undefined;
            }} onSetSavingsTarget={(month, savingsTarget) => {
              if (budget.loading) throw new Error('Il piano è in caricamento. Riprova tra poco.');
              const current = budget.budgetHistory.find(plan => plan.month === month);
              const previous = budget.budgetHistory.find(plan => plan.month < month);
              const base = current ?? initMonthlyBudget({ month, previous });
              const draft = applyMonthlyBudgetEdit(base, { savingsTarget }, Date.now());
              return budget.saveMonthlyBudget(month, draft, revisionOf(current), true);
            }} />
        } />
        <Route path="/recap/:ym" element={
          <div className={page(W.reading)}>
            <MonthlyRecapScreen transactions={tx.transactions} />
          </div>
        } />
        <Route path="/forecast-v3" element={
          <div className={page(W.admin)}>
            <ForecastV3Screen
              transactions={tx.transactions}
              expenseCategories={visibleCategories.filter(c => c.kind === 'expense')}
              monthlyIncome={tx.monthlyIncome}
              monthlyInvestments={tx.monthlyInvestments}
              isAdmin={true}
              forecastV4Enabled={isForecastV4EnabledForUser(user)}
              allCategories={visibleCategories}
              accounts={visibleAccounts}
              budget={budget.budget}
              budgetHistoryV4={budget.budgetHistory}
              currentMonthBudgetStatus={budget.monthlyStatus}
              settingsSnapshot={{
                includeInvestments,
                enableBudget,
                enableInvestments,
                aiEnabled,
                analysisDepth: insightDepth,
              }}
              userId={user.uid}
            />
          </div>
        } />
        {/* Gated features (central rollout registry, admin-only for now).
            Data access is additionally enforced by Firestore rules. */}
        <Route path="/wealth-v2" element={
          isFeatureEnabled('wealth_v2', user)
            ? <div className={page(W.wide)}>
                <WealthV2Screen user={user} transactions={tx.transactions} liquidity={tx.liquidity} />
              </div>
            : <Navigate to="/" replace />
        } />
        <Route path="/commitments" element={
          isFeatureEnabled('commitments', user)
            ? <div className={page(W.reading)}>
                <CommitmentsScreen transactions={tx.allTransactions} />
              </div>
            : <Navigate to="/" replace />
        } />
        <Route path="/monthly-plan" element={
          isFeatureEnabled('monthly_plan_v2', user)
            ? <div className={page(W.wide)}>
                <WrappedPlanLink userId={user.uid} admin={isAdminUser(user)} />
                <MonthlyPlanScreen user={user} transactions={tx.transactions}
                  monthlyIncome={tx.monthlyIncome} monthlyInvestments={tx.monthlyInvestments} />
              </div>
            : <Navigate to="/" replace />
        } />
        {/* Admin-only metrics dashboard — gated on the admin identity because
            it reads admin-only DATA (metrics/*), not to hide a feature. */}
        <Route path="/metrics" element={
          isAdminUser(user)
            ? <div className={page(W.admin)}><MetricsScreen /></div>
            : <Navigate to="/" replace />
        } />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      {movement && <MovementDetail movement={movement} transactions={tx.transactions}
        onClose={() => setSelection(null)} onEdit={() => actOnMovement(() => editing.openEdit(movement))}
        onRefund={() => actOnMovement(() => editing.openRefund(movement.id))}/> }
    </Suspense>
  );
}
