import {SettingsHeaderProvider} from './shared/providers/SettingsHeaderProvider';
import {EmojiCatalogProvider} from './shared/providers/EmojiCatalogProvider';
import { useState, useEffect, useMemo, useRef, type ComponentProps } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './shared/hooks/useAuth';
import { useTransactions } from './shared/hooks/useTransactions';
import { SettingsProvider, useSettings } from './shared/providers/settings';
import { useBudget } from './shared/hooks/useBudget';
import { greeting, monthContext } from './utils';
import { catchUpRecurring } from './shared/recurrence';
import { reconcilePendingInvestments, romeTodayISO } from './features/investments/investmentValueSync';
import { useOnboarding } from './features/onboarding/useOnboarding';
import { OnboardingScreen } from './features/onboarding/OnboardingScreen';
import { ONBOARDING_VERSION } from './features/onboarding/onboardingTypes';
import { LoginScreen } from './shared/components/LoginScreen';
import { BudgetSetupBanner } from './features/budget/BudgetSetupBanner';
import { RecapPrompt } from './features/recap/RecapPrompt';
import { useUiRouteFocus } from './shared/hooks/useUiRouteFocus';
import { isAdminUser } from './shared/featureFlags';
import { isFeatureEnabled } from './shared/featureRollout';
import { TransactionModal } from './features/transactions/TransactionModal';
import { SeriesDetailSheet } from './features/transactions/SeriesDetailSheet';
import { RefundSheet } from './features/transactions/RefundSheet';
import { MultiRefundSheet } from './features/transactions/MultiRefundSheet';
import { CreditCardSettlementSheet } from './features/transactions/CreditCardSettlementSheet';
import { ImportModal } from './features/transactions/ImportModal';
import { BottomNav } from './shared/components/BottomNav';
import { SideNav } from './shared/components/SideNav';
import { SplashScreen } from './shared/components/SplashScreen';
import { ArcLogo } from './shared/components/ArcLogo';
import { PushPromoSheet } from './shared/components/PushPromoSheet';
import { WhatsNewModal, isWhatsNewPending } from './shared/components/WhatsNewModal';
import { ReleaseNotice } from './features/notifications/ReleaseNotice';
import { pushSupported, hasLocalToken } from './shared/push';
import { recordActivity, logEvent } from './shared/analytics/metrics';
import { ErrorBoundary } from './app/ErrorBoundary';
import { SyncStatusBanner } from './app/SyncStatusBanner';
import { AppHeader } from './app/AppHeader';
import { AppRoutes } from './app/AppRoutes';
import { WrappedEntryCard } from './features/wrapped/WrappedEntryCard';
import { useTransactionEditing } from './app/useTransactionEditing';
import { useWealthSnapshot } from './features/wealth/useWealthSnapshot';
import { useApplePayPending } from './features/applePay/useApplePayPending';
import { UiVersionProvider, useUiVersion } from './shared/providers/UiVersionProvider';
import { AdaptiveNav } from './shared/components/AdaptiveNav';
import type { ApplePayPendingPayment, Transaction } from './types';

function Loader({ phase }: { phase: string }) {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setSecs(s => s + 1), 1000);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { clearInterval(t); document.body.style.overflow = prev; };
  }, []);
  return (
    <div className="fixed inset-0 bg-bg flex flex-col items-center justify-center gap-4 overflow-hidden overscroll-none">
      <div className="animate-spin" style={{ animationDuration: '1.2s' }}>
        <ArcLogo size={28} />
      </div>
      <p className={`text-xs text-secondary transition-opacity duration-300 ${secs >= 3 ? 'opacity-100' : 'opacity-0'}`}>{phase} · {secs}s</p>
    </div>
  );
}

/** Bootstrap only: splash, auth gate, providers. Everything else lives in Main. */
export default function App() {
  const { user, loading: authLoading, session: authSession, error: authError, signIn, logOut, deleteAccount } = useAuth();
  const [splashReady, setSplashReady] = useState(false);

  // Auth state resolved (logged in or not) → let the splash fade out.
  useEffect(() => {
    if (!authLoading) setSplashReady(true);
  }, [authLoading]);

  return (
    <ErrorBoundary>
      <UiVersionProvider user={authLoading ? null : user}>
      <SplashScreen isReady={splashReady} />
      {authLoading ? (
        <Loader phase="Accesso" />
      ) : !user ? (
        <LoginScreen onSignIn={signIn} error={authError} />
      ) : (
        <SettingsProvider key={authSession} user={user}>
          <EmojiCatalogProvider uid={user.uid}><SettingsHeaderProvider><SettingsGate user={user} onLogOut={logOut} onDeleteAccount={deleteAccount} /></SettingsHeaderProvider></EmojiCatalogProvider>
        </SettingsProvider>
      )}
      </UiVersionProvider>
    </ErrorBoundary>
  );
}

type SessionProps = {
  user: import('firebase/auth').User;
  onLogOut: () => void;
  onDeleteAccount: () => Promise<void>;
};

function SettingsGate(props: SessionProps) {
  const { settingsStatus, settingsLoaded, settingsMessage, retrySettings, dismissSettingsMessage } = useSettings();
  const unavailable = settingsStatus === 'offline' || settingsStatus === 'error';
  if (!settingsLoaded) {
    if (!unavailable) return <Loader phase="Caricamento impostazioni" />;
    return <main className="fixed inset-0 bg-bg flex flex-col items-center justify-center gap-4 p-6 text-center">
      <p role="status">{settingsMessage ?? 'Connettiti per caricare le impostazioni del tuo account.'}</p>
      <button type="button" className="cta-gold-fill px-5 py-3 rounded-xl" onClick={retrySettings}>Riprova</button>
      <button type="button" className="text-secondary" onClick={props.onLogOut}>Esci</button>
    </main>;
  }
  return <>
    <OnboardingGate {...props} />
    {(unavailable || settingsMessage) && <div role="status" className="fixed bottom-24 left-4 right-4 z-[70] mx-auto max-w-md rounded-xl bg-card text-primary shadow-elev-1 p-4 flex items-center justify-between gap-3">
      <span>{settingsMessage ?? 'Impostazioni in sola lettura finché la connessione non torna.'}</span>
      <button type="button" className="font-semibold shrink-0" onClick={unavailable ? retrySettings : dismissSettingsMessage}>
        {unavailable ? 'Riprova' : 'Chiudi'}
      </button>
    </div>}
  </>;
}

function OnboardingGate({ user, onLogOut, onDeleteAccount }: SessionProps) {
  const { legacySettings } = useSettings();
  const { onboarding, loading, updateOnboarding, completeOnboarding, skipOnboarding } = useOnboarding(user.uid, legacySettings);

  if (loading) return <Loader phase="Caricamento" />;

  if (!onboarding || !onboarding.completed) {
    return (
      <OnboardingWithTransactions
        user={user}
        uid={user.uid}
        onboarding={onboarding ?? { completed: false, version: ONBOARDING_VERSION, currentStep: 0, goals: [], dataMode: null }}
        updateOnboarding={updateOnboarding}
        completeOnboarding={completeOnboarding}
        skipOnboarding={skipOnboarding}
      />
    );
  }

  return <Main user={user} onLogOut={onLogOut} onDeleteAccount={onDeleteAccount} />;
}

/** Subscribe only while the guided journey is visible. Its first reading uses
 * the same persisted transactions as Main, including newly imported rows. */
function OnboardingWithTransactions({ user, ...props }: ComponentProps<typeof OnboardingScreen> & { user: import('firebase/auth').User }) {
  const ui3 = useUiVersion() === '3.0';
  const { accounts, categories, includeInvestments, enableInvestments } = useSettings();
  const tx = useTransactions(ui3 ? user : null, accounts, includeInvestments, categories, enableInvestments);
  return <OnboardingScreen {...props} transactions={ui3 ? tx.transactions : undefined} transactionsLoading={ui3 && tx.loading} transactionsError={ui3 ? tx.error : undefined} />;
}

function Main({ user, onLogOut, onDeleteAccount }: {
  user: import('firebase/auth').User;
  onLogOut: () => void;
  onDeleteAccount: () => Promise<void>;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const uiVersion = useUiVersion();
  const {
    accounts, categories, includeInvestments, enableInvestments, enableBudget,
    settingsLoaded, investmentValuesReady, aiEnabled, applePayCardMappings, saveApplePayCardMapping,
  } = useSettings();
  const tx = useTransactions(user, accounts, includeInvestments, categories, enableInvestments);
  const budget = useBudget(user);
  const editing = useTransactionEditing(user, tx);
  const applePay = useApplePayPending(user);
  const [reviewingApplePay, setReviewingApplePay] = useState<ApplePayPendingPayment | null>(null);

  const applePayInitialValues = useMemo<Partial<Omit<Transaction, 'id'>> | undefined>(() => {
    if (!reviewingApplePay) return undefined;
    const currentMapping = applePayCardMappings.find(m => m.cardKey === reviewingApplePay.cardKey);
    const mappedAccount = currentMapping?.accountId ?? reviewingApplePay.accountId;
    const account = mappedAccount && accounts.some(a => a.id === mappedAccount && !a.archived)
      ? mappedAccount
      : undefined;
    return {
      type: 'expense',
      // Sunny is euro-only. A foreign-currency Wallet amount must be converted
      // deliberately instead of being silently treated as euros.
      amount: reviewingApplePay.currency === 'EUR' ? reviewingApplePay.amount : 0,
      date: reviewingApplePay.date,
      description: reviewingApplePay.description || reviewingApplePay.merchant,
      account,
      source: 'apple_pay',
      sourceId: reviewingApplePay.id,
    };
  }, [reviewingApplePay, applePayCardMappings, accounts]);

  const confirmApplePay = async (_deleteIds: string[], create: Omit<Transaction, 'id'>[]) => {
    if (!reviewingApplePay) throw new Error('no-apple-pay-payment-selected');
    await applePay.confirmPayment(reviewingApplePay, create);
    // First successful use of an unknown card teaches Sunny the account. An
    // existing mapping is changed only from Settings, so one unusual purchase
    // cannot silently rewire every future payment from that card.
    const known = applePayCardMappings.some(m => m.cardKey === reviewingApplePay.cardKey);
    const sourceAccount = create.find(t => t.account)?.account;
    if (!known && sourceAccount) {
      saveApplePayCardMapping({
        cardKey: reviewingApplePay.cardKey,
        cardLabel: reviewingApplePay.cardLabel,
        accountId: sourceAccount,
      }, true);
    }
    logEvent(user.uid, 'tx_add');
  };

  // Fotografia settimanale del patrimonio: costruisce lo storico che i dati
  // non hanno (il controvalore esiste solo come "valore di adesso").
  useWealthSnapshot({
    user, transactions: tx.transactions, accounts, categories,
    synced: tx.synced, settingsLoaded: settingsLoaded && investmentValuesReady,
  });

  const [importOpen, setImportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showPushPromo, setShowPushPromo] = useState(false);
  // Deciso una volta sola: vedi il commento al montaggio di ReleaseNotice.
  const [whatsNewPending] = useState(()=>isWhatsNewPending(user.uid));

  const isSettings = location.pathname.startsWith('/settings');
  const firstName = user.displayName?.split(' ')[0] ?? 'utente';
  const brand = `${greeting()}, ${firstName}`;

  // Reset scroll to top on every route change. The real scroller is the
  // #app-scroll container (the body/window never scrolls — see its overflow
  // setup below), so window.scrollTo alone is a no-op on desktop: reset that
  // element too.
  useUiRouteFocus();

  // Show the push promo sheet once to iOS PWA users who haven't enabled push.
  useEffect(() => {
    const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches
      || (navigator as unknown as { standalone?: boolean }).standalone === true;
    if (!isIOS || !isStandalone) return;
    const key = `sunny:pushPromo:${user.uid}`;
    if (localStorage.getItem(key)) return;
    const alreadyEnabled =
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted' &&
      hasLocalToken();
    if (alreadyEnabled) return;
    let cancelled = false;
    const t = setTimeout(() => {
      pushSupported().then(ok => { if (!cancelled && ok) setShowPushPromo(true); });
    }, 1500);
    return () => { cancelled = true; clearTimeout(t); };
  }, [user?.uid]);

  const dismissPushPromo = () => {
    try { localStorage.setItem(`sunny:pushPromo:${user.uid}`, '1'); } catch { /* ignore */ }
    setShowPushPromo(false);
  };

  // Self-hosted metrics: record presence + app_open once per browser session.
  // Fire-and-forget (recordActivity is debounced via sessionStorage); never
  // blocks render and never surfaces an error to the UI.
  useEffect(() => {
    recordActivity(user.uid);
    logEvent(user.uid, 'app_open');
  }, [user.uid]);

  // metrics: if the app was opened from a notification (push link carries
  // ?notif=1), log notif_open once and strip the param from the URL.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('notif') !== '1') return;
    logEvent(user.uid, 'notif_open');
    params.delete('notif');
    const qs = params.toString();
    window.history.replaceState({}, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
  }, [user.uid]);

  // On login (first server-confirmed snapshot): move anything "Programmato" whose
  // date is already due (<= today) into "Fatto" by materializing overdue recurring
  // occurrences right away, instead of waiting for the nightly Cloud Function.
  // Gated on `synced` so it only runs on real server data (never on stale cache).
  const caughtUp = useRef(false);
  useEffect(() => {
    if (!tx.synced || caughtUp.current) return;
    caughtUp.current = true;
    const todayISO = new Date().toISOString().slice(0, 10);
    const { creates, advance } = catchUpRecurring(tx.transactions, todayISO);
    if (creates.length || advance.length) tx.materializeRecurring(creates, advance);
    // Investments that were future-dated at write time and are now due: apply
    // their controvalore effect EXACTLY ONCE (idempotent reconciler — each doc
    // is re-checked inside the transaction, so multi-device races are safe).
    const dueISO = romeTodayISO();
    const pendingDue = tx.transactions
      .filter(t => t.valuePending === true && !t.valueEffect && t.date <= dueISO)
      .map(t => t.id);
    if (pendingDue.length) {
      reconcilePendingInvestments(user.uid, pendingDue).catch(e =>
        console.error('reconcilePendingInvestments failed', (e as { code?: string })?.code ?? e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tx.synced]);

  return (
    <div data-liquid-ui={uiVersion==='3.0'&&!location.pathname.startsWith('/wrapped/')?'true':undefined} data-ui-version={uiVersion} className={uiVersion === '3.0' ? 'h-full app-shell ui3-shell' : 'h-full md:flex ui-v2'}>
      {/* Global backdrop for settings dropdown — outside the header stacking context */}
      {settingsOpen && (!isSettings || uiVersion === '3.0') && (
        <div className="fixed inset-0 z-[35]" onClick={() => setSettingsOpen(false)} />
      )}

      {/* Desktop sidebar */}
      {uiVersion === '3.0'
        ? <AdaptiveNav onAdd={editing.openAdd} onImport={() => setImportOpen(true)} aiEnabled={aiEnabled}
            showCommitments={isFeatureEnabled('commitments', user)} isSettings={isSettings} />
        : <SideNav loading={tx.loading} onAdd={editing.openAdd} onImport={() => setImportOpen(true)} aiEnabled={aiEnabled}
            transactions={tx.allTransactions} showCommitments={isFeatureEnabled('commitments', user)} />}

      {/* Content (shifted right by sidebar on desktop) */}
      <div className={`app-content flex-1 min-w-0 flex flex-col h-full overflow-hidden ${uiVersion === '2.0' ? 'md:ml-[220px]' : ''}`}>

        <AppHeader
          brand={brand} monthLine={monthContext()}
          loading={tx.loading} isSettings={isSettings}
          settingsOpen={settingsOpen} onToggleSettings={setSettingsOpen}
          onImport={() => setImportOpen(true)}
          aiEnabled={aiEnabled}
          showCommitments={isFeatureEnabled('commitments', user)}
        />

        {!location.pathname.startsWith('/wrapped/') && (
          <WrappedEntryCard key={user.uid} userId={user.uid} admin={isAdminUser(user)} transactions={tx.transactions} projected={editing.projected}
            onOpen={year => navigate(`/wrapped/${year}`)} />
        )}

        {/* Scroll container — the ONLY element that scrolls; body stays still.
            id lets sheets lock THIS scroller (not body) while open. */}
        <div id="app-scroll" className="flex-1 overflow-y-auto overscroll-contain">

        <SyncStatusBanner error={tx.error} />

        {/* New-month recap nudge — once per month per device (localStorage) */}
        <RecapPrompt transactions={tx.transactions} />

        {/* Budget month-setup prompt — shown until the current month is confirmed */}
        {uiVersion !== '3.0' && enableBudget && budget.showBudgetPrompt && !isSettings && (
          <div className="max-w-2xl mx-auto md:max-w-none px-4 md:px-8 pt-3">
            <BudgetSetupBanner
              month={budget.currentMonth}
              copiedFromPrevious={budget.monthlySource === 'copied_from_previous_month'}
              onConfirm={budget.confirmCurrentMonth}
              onEdit={() => navigate('/budget')}
            />
          </div>
        )}

        <main id="page-content" tabIndex={-1} className="app-main max-w-2xl mx-auto md:max-w-none px-4 md:px-8 pt-4 md:pt-2 pb-24 md:pb-2">
          <AppRoutes
            user={user} brand={brand} tx={tx} budget={budget} editing={editing}
            applePayPayments={applePay.payments} applePayLoading={applePay.loading}
            applePayError={applePay.error} onReviewApplePay={setReviewingApplePay}
            onIgnoreApplePay={applePay.ignorePayment}
            onLogOut={onLogOut} onDeleteAccount={onDeleteAccount}
            onImport={() => setImportOpen(true)}
          />
        </main>

        </div>{/* end scroll container */}

        {/* Mobile-only bottom nav */}
        {uiVersion === '2.0' && !isSettings && <BottomNav onAdd={editing.openAdd} />}
      </div>

      <TransactionModal
        open={editing.modalOpen} editing={editing.editing} groupTransfers={editing.groupTransfers} seriesEdit={editing.seriesEdit}
        defaultType={editing.defaultType} recognize={editing.recognize ?? undefined}
        awaitSave={uiVersion === '3.0' || !!editing.editing}
        initialValues={editing.scheduledDate ? { date: editing.scheduledDate } : undefined}
        sourceBanner={editing.scheduledDate ? 'Spesa programmata registrata: Salva crea un movimento futuro, non una simulazione.' : undefined}
        transactions={tx.transactions}
        onClose={editing.closeModal}
        onSave={editing.handleSave}
        onRegisterRefund={id => { editing.closeModal(); editing.openRefund(id); }}
        onEditRefund={r => { editing.closeModal(); editing.openRefund(undefined, r); }}
      />
      <TransactionModal
        open={!!reviewingApplePay}
        editing={null}
        defaultType="expense"
        initialValues={applePayInitialValues}
        typeLocked
        awaitSave
        singleSave
        title="Conferma Apple Pay"
        sourceBanner={reviewingApplePay
          ? reviewingApplePay.currency === 'EUR'
            ? `Ricevuto da ${reviewingApplePay.cardLabel}. Controlla i dati: il saldo cambierà solo dopo la conferma.`
            : `Pagamento in ${reviewingApplePay.currency} ricevuto da ${reviewingApplePay.cardLabel}. Inserisci l'importo convertito in euro prima di confermare.`
          : undefined}
        saveLabel="Conferma pagamento"
        recognize={editing.recognize ?? undefined}
        transactions={tx.transactions}
        onClose={() => setReviewingApplePay(null)}
        onSave={confirmApplePay}
      />
      <RefundSheet
        open={editing.refundOpen}
        transactions={tx.transactions}
        expenseId={editing.refundExpenseId}
        editing={editing.refundEditing}
        onClose={editing.closeRefund}
        onSave={editing.saveRefund}
      />
      <MultiRefundSheet
        open={editing.multiRefundOpen}
        transactions={tx.transactions}
        expenseIds={editing.multiRefundExpenseIds}
        editingGroupId={editing.multiRefundGroupId}
        loadingSources={editing.multiRefundLoading}
        sourceError={editing.multiRefundError}
        onClose={editing.closeMultiRefund}
        onSave={editing.saveMultiRefund}
        onDelete={editing.multiRefundGroupId ? editing.deleteMultiRefund : undefined}
      />
      <CreditCardSettlementSheet transaction={editing.settlementDetail} onClose={editing.closeSettlementDetail} />
      <SeriesDetailSheet
        open={!!editing.seriesDetail}
        anchor={editing.seriesDetail}
        allTransactions={tx.allTransactions}
        onClose={editing.closeSeriesDetail}
        onEditSingle={t => { editing.closeSeriesDetail(); editing.startEdit(t, false); }}
        onEditSeries={editing.openSeriesEdit}
        onViewMovements={sid => { editing.closeSeriesDetail(); navigate(`/transactions?series=${sid}`); }}
      />
      {/* Import CSV: gli investimenti importati restano UNMANAGED (nessun effetto
          sul controvalore) — lo storico importato è già riconciliato a mano. */}
      <ImportModal open={importOpen} onClose={() => setImportOpen(false)}
        onImport={txs => tx.addTransactions(txs, { syncInvestments: false })} />
      <PushPromoSheet
        open={showPushPromo}
        onClose={dismissPushPromo}
        onGoToSettings={() => { dismissPushPromo(); navigate('/settings'); }}
      />

      {/* "Novità" popup — shown once per highlighted release, to all users. */}
      <WhatsNewModal userId={user.uid} />

      {/* One-shot release notice — once per user per notice id, only after the
          initial data load (never over the loading state). Mai due popup
          insieme: se la release in evidenza deve ancora essere vista, l'avviso
          aspetta la prossima apertura (la decisione è presa una volta sola, al
          mount, così chiudendo il primo non ne compare subito un secondo). */}
      {!tx.loading && !whatsNewPending && <ReleaseNotice userId={user.uid} />}
    </div>
  );
}
