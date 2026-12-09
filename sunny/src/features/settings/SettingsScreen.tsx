import {AutomationSettings} from '../investments/AutomaticInvestmentControls';
import './ui31-settings.css';
import {useRegisterSettingsHeader,useSettingsHeader} from '../../shared/providers/SettingsHeaderProvider';
import {SETTINGS_TITLES,settingsParent,type SettingsSection} from './settingsNavigation';
import { SettingsMenuResults } from './SettingsMenuResults';
import { matchesSettingsQuery } from './settingsSearch';
import { SystemIcon } from '../../shared/components/SystemIcon';
import {useOriginBack} from '../../shared/hooks/useOriginBack';
import { useState, useEffect, useLayoutEffect, useRef, Children, isValidElement, ReactNode } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { User } from 'firebase/auth';
import { MacroCategoryDef, CategoryDef, AccountDef, Transaction, TransactionType, TYPE_META, TYPE_ORDER, typeColor } from '../../types';
import { useSettings } from '../../shared/providers/settings';
import { useAdminUiVersionSwitch, useUiVersion } from '../../shared/providers/UiVersionProvider';
import { usePush } from '../../shared/hooks/usePush';
import { EditDefSheet, DefDraft } from './EditDefSheet';
import {EmojiCatalogManager} from './EmojiCatalogManager';
import {updateCreditCardPolicies,assertAccountCanBeRemoved} from './creditCardSettings';
import {creditCardPolicyForMonth} from '../../../../functions/src/domain/creditCards';
import { FeedbackSheet } from '../feedback/FeedbackSheet';
import { ExpenseShortcutSection } from './ExpenseShortcutSection';
import { ArchivedCategories } from './ArchivedCategories';
import {assignCategoryMacro,macroKind,resolveMacroId,validateMacroName,validateMacroScopeChange} from '../../shared/macroCategories';
import { isCategoryUsed, isAccountUsed, visibleDefs } from './softDelete';
import { definitionChange } from '../../shared/providers/settingsSession';
import { useCashReserveDraft } from './useCashReserveDraft';
import { buildExportPayload, downloadJson, downloadCsv, BudgetExportInput } from './dataExport';
import { isForecastV4EnabledForUser } from '../forecast/forecastFeatureGate';
import { formatCurrency } from '../../utils';
import { isAdminUser } from '../../shared/featureFlags';
import { isFeatureEnabled } from '../../shared/featureRollout';
import { APP_VERSION, APP_CHANNEL, VERSIONS } from '../../appInfo';

interface Props {
  user: User;
  transactions: Transaction[];
  /** Monthly budget state — included in the GDPR data export when present. */
  budgetExport?: BudgetExportInput;
  onImport?: () => void;
  onLogOut: () => void;
  onDeleteAll: () => Promise<void>;
  onDeleteAccount: () => Promise<void>;
}

const newId = () => 'x_' + crypto.randomUUID();
type Sub = SettingsSection;

type DragState = {
  list: 'accounts' | TransactionType;
  fromIdx: number;
  overIdx: number;
  startY: number;
  revision: number;
};

function reorder<T>(arr: T[], from: number, to: number): T[] {
  const next = [...arr];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function SettingsScreen({ user, transactions, budgetExport, onImport, onLogOut, onDeleteAll, onDeleteAccount }: Props) {
  const navigate = useNavigate();
  const back=useOriginBack('/');
  const ui3 = useUiVersion() === '3.0';
  const selectUiVersion = useAdminUiVersionSwitch();
  const isAdmin = isAdminUser(user);
  const headerContext=useSettingsHeader();
  const location = useLocation();
  const { macroCategories, settingsLoaded, settingsRevision, changeSettings, categories, accounts, visibleCategories, visibleAccounts, theme, themePreference, includeInvestments, enableInvestments, enableBudget, insightDepth, aiEnabled, aiCoachWidgetEnabled, detailedInvestments, cashReserve, restoreCategory, saveTheme, saveIncludeInvestments, saveEnableInvestments, saveEnableBudget, saveInsightDepth, saveAiEnabled, saveAiCoachWidgetEnabled, saveCashReserve } = useSettings();
  const [sub, setSub] = useState<Sub>('menu');
  const [editing, setEditing] = useState<{ kind: 'macro' | 'category' | 'account'; draft: DefDraft; isNew: boolean; revision: number; withKind?: boolean } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  /** Filtro del menu impostazioni (solo la schermata elenco). */
  const [menuQuery, setMenuQuery] = useState('');
  const [pushMsg, setPushMsg] = useState<string | null>(null);
  const [testMsg, setTestMsg] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const push = usePush(user);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [dragState, setDrag] = useState<DragState | null>(null);
  const drag = dragState?.revision === settingsRevision ? dragState : null;
  const [reorderError, setReorderError] = useState('');
  useEffect(() => {
    if (dragState && dragState.revision !== settingsRevision) {
      setDrag(null);
      setReorderError('L’ordine è cambiato. Riprova dopo la sincronizzazione.');
    }
  }, [dragState, settingsRevision]);

  // When switching settings sub-screen, jump back to the top so the header (with
  // the back arrow) is always in view — otherwise, returning from a long
  // sub-screen leaves you scrolled down with no visible way back.
  const menuReturn = useRef<{ top: number; text: string | null }>({top:0,text:null});
  useLayoutEffect(() => {
    if(ui3||headerContext) {
      const scroller=document.getElementById('app-scroll');
      if(scroller) scroller.scrollTop=sub==='menu'?menuReturn.current.top:0;
      const target=sub==='menu' ? Array.from(document.querySelectorAll<HTMLButtonElement>('.ui-settings-menu button,#page-content button')).find(el=>el.textContent===menuReturn.current.text&&el.getClientRects().length)??document.getElementById('settings-header-title') : document.getElementById('settings-header-title')??document.querySelector<HTMLElement>('.ui-settings-detail h1');
      if(target) { if(target.tabIndex<0 && !target.hasAttribute('tabindex')) target.tabIndex=-1; target.focus({preventScroll:true}); }
      return;
    }
    document.getElementById('app-scroll')?.scrollTo(0,0);
    window.scrollTo({ top: 0 });
    document.scrollingElement?.scrollTo({ top: 0 });
  }, [sub,!!headerContext]);

  // Deep-link support: e.g. /settings?section=generali jumps straight to a
  // sub-section (used by the "Attiva budget" shortcut on the disabled screen).
  useEffect(() => {
    const s = new URLSearchParams(location.search).get('section');
    const valid=Object.keys(SETTINGS_TITLES) as Sub[];
    setSub(s && (valid as string[]).includes(s)&&(s!=='emoji'||isAdmin)?s as Sub:'menu');
  }, [location.search,isAdmin]);

  const exportJson = () => downloadJson({...buildExportPayload(user, categories, accounts, transactions, budgetExport),macroCategories});
  const exportCsv = () => downloadCsv(transactions);

  // Admin-only entry point to the Forecast screen (which hosts the V4 panel).
  // The screen has no link in the main nav; this gives admins a way in without
  // exposing anything to normal users.
  const forecastV4Enabled = isForecastV4EnabledForUser(user);
  // Admin-only entry to the metrics dashboard. This is admin DATA access (the
  // metrics/* collection is admin-readable in firestore.rules), the one
  // genuine admin data access, separate from feature rollouts.
  // Il Wrapped si apre da solo il 20 dicembre. Questa riga serve a guardarlo
  // fuori stagione, con i dati che ci sono in quel momento: da qui a marzo
  // racconta gennaio-marzo, non un anno finto.
  const currentYear = new Date().getFullYear();

  const handleDeleteAccount = async () => {
    setDeletingAccount(true);
    setDeleteError(null);
    try {
      await onDeleteAccount();
      // On success onAuthStateChanged fires null and the app returns to login.
    } catch {
      setDeleteError('Eliminazione non riuscita. Potrebbe servire un nuovo accesso: riprova.');
      setDeletingAccount(false);
      setConfirmDeleteAccount(false);
    }
  };

  // Keep a ref for stable event handlers that always see latest state
  const ref = useRef({ drag, accounts, categories, changeSettings });
  ref.current = { drag, accounts, categories, changeSettings };

  useEffect(() => {
    if (!drag) return;
    const onMove = (e: PointerEvent) => {
      const { drag: d, accounts: accs, categories: cats } = ref.current;
      if (!d) return;
      // Indices are computed against the VISIBLE (rendered) lists.
      const listLen = d.list === 'accounts'
        ? visibleDefs(accs).length
        : visibleDefs(cats).filter(c => c.kind === d.list).length;
      const delta = e.clientY - d.startY;
      const newOver = Math.max(0, Math.min(listLen - 1, d.fromIdx + Math.round(delta / 56)));
      setDrag(prev => prev && newOver !== prev.overIdx ? { ...prev, overIdx: newOver } : prev);
    };
    const onEnd = () => {
      const { drag: d, accounts: accs, categories: cats, changeSettings: commit } = ref.current;
      if (d && d.fromIdx !== d.overIdx) {
        const archived = (d.list === 'accounts' ? accs : cats).filter(def => def.archived);
        const field = d.list === 'accounts' ? 'accounts' : 'categories';
        let visible: (AccountDef | CategoryDef)[];
        if (d.list === 'accounts') visible = reorder(visibleDefs(accs), d.fromIdx, d.overIdx);
        else {
          const all = visibleDefs(cats);
          const kind = reorder(all.filter(c => c.kind === d.list), d.fromIdx, d.overIdx);
          let index = 0;
          visible = all.map(c => c.kind === d.list ? kind[index++] : c);
        }
        if (visible.every(Boolean)) {
          void commit([{ action: 'order', field, ids: [...visible, ...archived].map(def => def.id) }], d.revision)
            .catch(error => setReorderError(error.message));
        }
      }
      setDrag(null);
    };
    const cancel = () => setDrag(null);
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onEnd);
    document.addEventListener('pointercancel', cancel);
    return () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onEnd);
      document.removeEventListener('pointercancel', cancel);
    };
  }, [!!drag]); // eslint-disable-line react-hooks/exhaustive-deps

  const openCategory = (c?: CategoryDef, forKind?: TransactionType) => setEditing({
    kind: 'category', isNew: !c, revision: settingsRevision,
    withKind: !forKind,
    draft: c ? { ...c,macroCategoryId:resolveMacroId(c,macroCategories) } : { id: newId(), label: '', icon: '•', color: '#8A9270', kind: forKind ?? 'expense' },
  });
  const openAccount = (a?: AccountDef) => setEditing({
    kind: 'account', isNew: !a, revision: settingsRevision,
    draft: a ? { ...a } : { id: newId(), label: '', icon: '🏦', color: '#6FA8DC' },
  });

  const openMacro=(m?:MacroCategoryDef)=>setEditing({kind:'macro',isNew:!m,revision:settingsRevision,draft:m?{...m,kind:macroKind(m)}:{id:newId(),label:'',icon:'🏷️',color:'#8A9270',kind:'expense'}});
  const save = async (d: DefDraft) => {
    if (!editing) return;
    if(editing.kind==='macro'){
      const kind=d.kind==='investment'?'investment':'expense';
      validateMacroScopeChange(d.id,kind,categories,macroCategories);
      const def:MacroCategoryDef={id:d.id,label:validateMacroName(d.label,d.id,macroCategories,kind),icon:d.icon,color:d.color,kind};
      const previous = macroCategories.find(m => m.id === d.id);
      await changeSettings([definitionChange('macroCategories', def, previous)], editing.revision);
    } else if (editing.kind === 'category') {
      const kind = d.kind ?? 'expense';
      // Start from the EXISTING definition so fields the sheet doesn't edit
      // (currentValue, lastValueUpdate, archived) survive the edit — the
      // controvalore sync depends on them.
      const prev = categories.find(c => c.id === d.id);
      let def: CategoryDef = { ...(prev ?? {}), id: d.id, label: d.label, icon: d.icon, color: d.color, kind };
      delete def.initialBalance; delete def.fundType; delete def.tfrAmount; delete def.subscriptionDate;
      delete def.financedAmount;
      def=assignCategoryMacro(def,d.macroCategoryId??'',macroCategories);
      if (kind === 'investment') {
        if (d.initialBalance !== undefined) def.initialBalance = d.initialBalance;
        if (d.fundType) def.fundType = d.fundType;
        if (d.fundType === 'pension' && d.tfrAmount !== undefined) def.tfrAmount = d.tfrAmount;
        if (d.subscriptionDate) def.subscriptionDate = d.subscriptionDate;
      } else {
        // No longer an investment: the manual market value loses meaning.
        delete def.currentValue; delete def.lastValueUpdate;
        if (kind === 'expense' && d.financedAmount !== undefined) def.financedAmount = d.financedAmount;
      }
      await changeSettings([definitionChange('categories', def, prev)], editing.revision);
    } else {
      const prev = accounts.find(a => a.id === d.id);
      const def: AccountDef = { ...(prev ?? {}), id: d.id, label: d.label, icon: d.icon, color: d.color };
      delete def.initialBalance;
      if (d.initialBalance !== undefined) def.initialBalance = d.initialBalance;
      if (d.isInvestment) def.isInvestment = true;
      if (d.excludeFromNetWorth) def.excludeFromNetWorth = true;
      else delete def.excludeFromNetWorth;
      const policies=updateCreditCardPolicies(def,d,accounts,new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),transactions);
      if(policies)def.creditCardPolicies=policies;
      await changeSettings([definitionChange('accounts', def, prev)], editing.revision);
    }
    setEditing(null);
  };

  const remove = async (id: string) => {
    if (!editing) return;
    if (editing.kind === 'macro') {
      await changeSettings([{ action: 'remove', field: 'macroCategories', id }], editing.revision);
    } else if (editing.kind === 'category') {
      await changeSettings([{ action: isCategoryUsed(transactions, id) ? 'archive' : 'remove', field: 'categories', id }], editing.revision);
    } else {
      const account = accounts.find(a => a.id === id);
      if (account) assertAccountCanBeRemoved(account, accounts, new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(new Date()), transactions);
      await changeSettings([{ action: isAccountUsed(transactions, id) ? 'archive' : 'remove', field: 'accounts', id }], editing.revision);
    }
    setEditing(null);
  };

  const enterSub = (s: Sub) => {
    if(sub==='menu') menuReturn.current={top:document.getElementById('app-scroll')?.scrollTop??0,text:document.activeElement?.textContent??null};
    setSub(s); setEditMode(false);
  };
  const exitToMenu = () => { setSub('menu'); setEditMode(false); };
  const exitToGestione = () => { setSub('gestione'); setEditMode(false); };
  const toggleEditMode = () => { setEditMode(m => !m); setDrag(null); };
  const compactHeader=useRegisterSettingsHeader(SETTINGS_TITLES[sub],()=>{
    const parent=settingsParent(sub);
    if(parent==='gestione')exitToGestione();else if(parent==='menu')exitToMenu();else if(ui3)back();else if((window.history.state?.idx??0)>0)navigate(-1);else navigate('/');
  },sub==='accounts'||sub==='categories'?{label:editMode?'Fine':'Riordina',onClick:toggleEditMode}:undefined);
  // Management lists show only VISIBLE (non-archived) definitions.
  const catsByKind = (k: TransactionType) => visibleCategories.filter(c => c.kind === k);

  // Live-preview helpers during drag (all on the visible lists)
  const liveAccounts = drag?.list === 'accounts'
    ? reorder(visibleAccounts, drag.fromIdx, drag.overIdx)
    : visibleAccounts;
  const liveCats = (k: TransactionType) => {
    const base = catsByKind(k);
    return drag?.list === k ? reorder(base, drag.fromIdx, drag.overIdx) : base;
  };
  const draggingId = drag
    ? (drag.list === 'accounts'
      ? visibleAccounts[drag.fromIdx]?.id
      : catsByKind(drag.list as TransactionType)[drag.fromIdx]?.id)
    : null;

  const startDrag = (list: 'accounts' | TransactionType, idx: number, startY: number) => {
    setReorderError('');
    setDrag({ list, fromIdx: idx, overIdx: idx, startY, revision: settingsRevision });
  };

  // Reusable settings rows/blocks. The granular sub-screens compose
  // these individually; the legacy combined "Generali" page renders them all.
  const rowTheme = ui3 ? (
    <label className="sunny-theme-control">
      <span>Tema</span>
      <select value={themePreference} onChange={event => {
        const mode = event.target.value;
        if (mode === 'light' || mode === 'dark' || mode === 'system') saveTheme(mode);
      }}>
        <option value="light">Chiaro</option>
        <option value="dark">Scuro</option>
        <option value="system">Auto</option>
      </select>
    </label>
  ) : (
    <ToggleRow icon="🌙" label="Tema scuro" sub={theme === 'dark' ? 'Attivo' : 'Non attivo'}
      on={theme === 'dark'} onToggle={() => saveTheme(theme === 'dark' ? 'light' : 'dark')} />
  );
  const rowUiVersion = selectUiVersion && (
    <SwitchRow icon="📱" color="#B5A8C8" label="Usa interfaccia UI3"
      sub={ui3 ? 'UI3 attiva · passa a UI2' : 'UI2 attiva · passa a UI3'}
      on={ui3} onToggle={() => selectUiVersion(ui3 ? '2.0' : '3.0')} />
  );
  const rowInvest = (
    <ToggleRow
      icon="📊" label="Gestione investimenti"
      sub={enableInvestments ? 'Investi e tieni traccia del tuo portafoglio' : 'Investimenti nascosti da tutta l\'app'}
      on={enableInvestments}
      onToggle={() => saveEnableInvestments(!enableInvestments)}
    />
  );
  const rowIncludeInvest = enableInvestments ? (
    <ToggleRow
      icon="📈" label="Includi investito nel patrimonio"
      sub={includeInvestments ? 'Il patrimonio comprende il capitale investito' : 'Il patrimonio mostra solo la liquidità'}
      on={includeInvestments}
      onToggle={() => saveIncludeInvestments(!includeInvestments)}
    />
  ) : null;
  const rowBudget = (
    <ToggleRow
      icon="🎯" label="Gestione budget"
      sub={enableBudget ? 'Obiettivi, limiti di spesa e previsioni' : 'Budget nascosto — la scheda resta per riattivarlo'}
      on={enableBudget}
      onToggle={() => saveEnableBudget(!enableBudget)}
    />
  );
  const rowAiEnabled = isAdmin ? (
    <ToggleRow
      icon="✨" label="Suggerimenti AI"
      sub={aiEnabled ? 'Riepilogo mensile generato da Gemini' : 'Disattivato — nessuna chiamata all\'API'}
      on={aiEnabled}
      onToggle={() => saveAiEnabled(!aiEnabled)}
    />
  ) : null;
  const aiCoachChat = isAdmin && isFeatureEnabled('ai_coach_chat', user);
  const rowAiCoach = aiCoachChat ? (
    <ToggleRow
      icon="🤖" label="AI Coach"
      sub={!aiEnabled
        ? 'Serve "Suggerimenti AI" acceso'
        : aiCoachWidgetEnabled ? 'Ingresso "Chiedi a Sunny" nel Piano' : 'Nascosto'}
      on={aiCoachWidgetEnabled}
      onToggle={() => saveAiCoachWidgetEnabled(!aiCoachWidgetEnabled)}
    />
  ) : null;
  const blockDepth = (
    <div className="p-4">
      <div className="flex items-start gap-3.5 mb-3">
        <span className="text-2xl mt-0.5">🔍</span>
        <div>
          <p className="text-sm font-medium text-primary">Livello di analisi</p>
          <p className="text-xs text-secondary mt-0.5">
            {insightDepth === 'minimal'
              ? 'Solo scadenze ricorrenti'
              : insightDepth === 'medium'
              ? 'Previsioni e confronti principali'
              : 'Analisi completa con trend e statistiche'}
          </p>
        </div>
      </div>
      <div className="flex rounded-xl bg-elevated p-0.5 gap-0.5">
        {(['minimal', 'medium', 'advanced'] as const).map(d => (
          <button
            key={d}
            onClick={() => saveInsightDepth(d)}
            className={`flex-1 py-2 rounded-[10px] text-[13px] font-medium transition-colors ${
              insightDepth === d ? 'bg-gold text-bg' : 'text-secondary active:text-primary'
            }`}
          >
            {d === 'minimal' ? 'Minimal' : d === 'medium' ? 'Media' : 'Smanettone'}
          </button>
        ))}
      </div>
    </div>
  );
  const notificationsGroup = push.supported ? (
    <SettingsGroup title="Notifiche">
      <ToggleRow
        icon="🔔" label="Notifiche push"
        sub={
          !push.supported ? 'Non supportate su questo dispositivo'
          : push.enabled ? 'Attive su questo dispositivo'
          : 'Promemoria spese, pagamenti in arrivo, inattività e riepilogo mensile'
        }
        on={push.enabled}
        onToggle={async () => {
          if (push.busy) return;
          setPushMsg(null);
          if (push.enabled) { await push.disable(); return; }
          const res = await push.enable();
          if (!res.ok) setPushMsg(pushReason(res.reason));
        }}
      />
      {pushMsg && <p role="status" className="text-xs text-[#E08B8B] px-4 -mt-1 pb-3">{pushMsg}</p>}
      {push.enabled && (
        <>
          <ToggleRow
            icon="📝" label="Promemoria spese"
            sub="A metà giornata e la sera, se non hai ancora registrato nulla"
            on={push.reminders.logExpenses}
            onToggle={() => push.setReminder('logExpenses', !push.reminders.logExpenses)}
          />
          <ToggleRow
            icon="🔁" label="Voci ricorrenti"
            sub="Quando una ricorrenza viene registrata automaticamente"
            on={push.reminders.recurring}
            onToggle={() => push.setReminder('recurring', !push.reminders.recurring)}
          />
          <ToggleRow
            icon="📊" label="Riepilogo mensile"
            sub="A inizio mese, il resoconto del mese precedente"
            on={push.reminders.monthly}
            onToggle={() => push.setReminder('monthly', !push.reminders.monthly)}
          />
          <ToggleRow
            icon="📅" label="Pagamenti di domani"
            sub="Ricorrenti, abbonamenti e movimenti programmati previsti il giorno dopo"
            on={push.reminders.upcomingPayments}
            onToggle={() => push.setReminder('upcomingPayments', !push.reminders.upcomingPayments)}
          />
          <ToggleRow
            icon="💤" label="Promemoria inattività"
            sub="Se non registri movimenti da 5 giorni"
            on={push.reminders.inactivityReminder}
            onToggle={() => push.setReminder('inactivityReminder', !push.reminders.inactivityReminder)}
          />
          <ToggleRow
            icon="✨" label="Messaggi di incoraggiamento"
            sub="Ogni paio di giorni, un dato positivo sui tuoi conti"
            on={push.reminders.encouragement}
            onToggle={() => push.setReminder('encouragement', !push.reminders.encouragement)}
          />
          <div className="p-4 space-y-2">
            <button
              onClick={async () => {
                if (testing) return;
                setTesting(true); setTestMsg(null);
                const res = await push.test();
                setTesting(false);
                setTestMsg(res.ok ? '✅ Notifica inviata' : testReason(res.reason));
              }}
              className="w-full py-3 rounded-xl bg-elevated text-gold text-sm font-semibold active:scale-[0.98] transition-transform">
              {testing ? 'Invio…' : 'Invia notifica di prova'}
            </button>
            {testMsg && <p role="status" className="text-xs text-secondary px-1">{testMsg}</p>}
          </div>
        </>
      )}
    </SettingsGroup>
  ) : null;

  return (
    <div className="ui31-settings ui-settings space-y-6 pb-28 animate-fade-in" data-settings-sub={ui3 ? sub : undefined}>
      {(sub === 'menu' || ui3) && (
        <SettingsPane menu>
          {!compactHeader && <div className="flex items-center gap-2">
            <button onClick={() => ui3 ? back() : navigate(-1 as any)} aria-label="Indietro"
              className={ui3 ? 'ui-back' : 'w-9 h-9 -ml-2 flex items-center justify-center text-secondary active:text-primary'}>
              {ui3 ? '‹ Indietro' : <ChevronLeft />}
            </button>
            <h1 className="text-2xl font-bold text-primary tracking-[-0.03em] flex-1">{ui3 ? 'Profilo e impostazioni' : 'Impostazioni'}</h1>
          </div>}

          {ui3 && !compactHeader && <p className="ui31-settings-intro">Preferenze, funzioni e dati. Scegli come usare Sunny.</p>}
          {/* Profilo */}
          <div className="glass-card rounded-[20px] shadow-elev-1 p-4 flex items-center gap-3.5">
            {user.photoURL
              ? <img src={user.photoURL} alt="" className="w-[42px] h-[42px] rounded-full flex-none" />
              : <div className="w-[42px] h-[42px] rounded-full bg-green flex items-center justify-center text-bg font-bold flex-none">{(user.displayName ?? 'U')[0]}</div>}
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold text-primary truncate">{user.displayName}</p>
              <p className="text-[11.5px] text-tertiary truncate">{user.email}</p>
            </div>
          </div>

          {/* Ricerca: con una quarantina di voci, scorrerle tutte per trovarne
              una era il modo più lento. */}
          <div className="relative">
            <svg className="absolute left-3.5 top-1/2 -translate-y-1/2 text-secondary" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="7" /><path d="m21 21-4.35-4.35" />
            </svg>
            <input type="text" value={menuQuery} onChange={e => setMenuQuery(e.target.value)}
              placeholder="Cerca nelle impostazioni"
              aria-label="Cerca nelle impostazioni"
              className="w-full glass-card rounded-2xl pl-9 pr-14 py-2.5 text-[13.5px] text-primary placeholder:text-secondary/60 outline-none focus:ring-1 focus:ring-gold/40" />
            {ui3 && menuQuery && <button type="button" className="ui31-settings-search-clear" aria-label="Cancella ricerca impostazioni" onClick={() => setMenuQuery('')}>×</button>}
          </div>

          {/* Da sette gruppi a quattro. Gli interruttori più usati vivono nella
              riga stessa: aprire un sottolivello per un sì/no era un passo di
              troppo. Le voci che portano davvero da qualche parte tengono il
              chevron. */}
          <SettingsMenuResults active={ui3} query={menuQuery}>
              {(ui3 || selectUiVersion) && <MenuSection title="Aspetto" query={menuQuery}>
                {rowTheme}{rowUiVersion}
              </MenuSection>}
              {ui3 && <MenuSection title="Conti e categorie" query={menuQuery}>
                <Row icon="🗂️" color="#6FA8DC" label="Conti e categorie" sub="Saldi, emoji e ordine" onClick={()=>enterSub('gestione')}/>
              </MenuSection>}
              <MenuSection title={ui3?'Funzioni':"Come si comporta l'app"} query={menuQuery}>
                {!ui3 && !selectUiVersion && <SwitchRow icon="🌙" color="#8B8B8B" label="Tema scuro" sub="Chiaro o scuro"
                  on={theme === 'dark'} onToggle={() => saveTheme(theme === 'dark' ? 'light' : 'dark')} />}
                <SwitchRow icon="🎯" color="#E6B95C" label="Piano e budget" sub="Limiti di spesa e previsioni"
                  on={enableBudget} onToggle={() => saveEnableBudget(!enableBudget)} />
                {isAdmin && (
                  <SwitchRow icon="✨" color="#8A9270" label="AI abilitata" sub="Suggerimenti e riepilogo mensile"
                    on={aiEnabled} onToggle={() => saveAiEnabled(!aiEnabled)} />
                )}
                {aiCoachChat && (
                  <SwitchRow icon="🤖" color="#88B0C0" label="AI Coach"
                    sub={aiEnabled
                      ? 'Nel Piano: chiedi se puoi permetterti una spesa'
                      : 'Richiede "AI abilitata"'}
                    on={aiEnabled && aiCoachWidgetEnabled}
                    onToggle={() => { if (aiEnabled) saveAiCoachWidgetEnabled(!aiCoachWidgetEnabled); }} />
                )}
                <Row icon="🛟" color="#8FB0A0" label="Deposito di sicurezza"
                  sub="Quanto tenere da parte"
                  value={cashReserve > 0 ? formatCurrency(cashReserve) : 'Nessuno'}
                  onClick={() => enterSub('riserva')} />
                <Row icon="📊" color="#6FA8DC" label="Investimenti" sub="Portafoglio e capitale" onClick={() => enterSub('investimenti')} />
                <Row icon="🔍" color="#8B8B8B" label="Profondità delle analisi"
                  sub="Quanti dettagli negli insight" value={DEPTH_LABEL[insightDepth]} onClick={() => enterSub('avanzate')} />
              </MenuSection>

              <MenuSection title={ui3?"Dati":"I tuoi dati"} query={menuQuery}>
                {!ui3 && <Row icon="🗂️" color="#6FA8DC" label="Conti e categorie" sub="Saldi, icone, ordine" onClick={() => enterSub('gestione')} />}
                <Row icon="💾" color="#8A9270" label="Importa, esporta, elimina" sub="CSV, backup, cancellazione" onClick={() => enterSub('dati')} />
                <Row icon="⚡" color="#E6B95C" label="Comandi rapidi e Apple Pay" sub="Automazioni iPhone" onClick={() => enterSub('shortcut')} />
              </MenuSection>

              {push.supported && (
                <MenuSection title="Notifiche" query={menuQuery}>
                  <Row icon="🔔" color="#88B0C0" label="Promemoria e aggiornamenti" sub="Cosa ti arriva e quando" onClick={() => enterSub('notifiche')} />
                </MenuSection>
              )}

              <MenuSection title="Sunny" query={menuQuery}>
                <Row icon="💬" color="#E6B95C" label="Lascia un feedback" sub="Problemi, idee, suggerimenti" onClick={() => setFeedbackOpen(true)} />
                <Row icon="ℹ️" color="#88B0C0" label="Come funziona" sub="Calcoli e formule" onClick={() => enterSub('info')} />
                {forecastV4Enabled && (
                  <Row icon="🔮" color="#E6B95C" label="Previsione V4 (admin)" sub="Motore forecast sperimentale" onClick={() => navigate('/forecast-v3')} />
                )}
                {isAdmin && (
                  <Row icon="📈" color="#6FA8DC" label="Metriche (admin)" sub="DAU/WAU/MAU e engagement" onClick={() => navigate('/metrics')} />
                )}
                {isAdmin && (
                  <Row icon="✦" color="#E6B95C" label={`Sunny Wrapped ${currentYear} (admin)`}
                    sub="Anteprima della retrospettiva annuale"
                    onClick={() => navigate(`/wrapped/${currentYear}`)} />
                )}
                {isFeatureEnabled('wealth_v2', user) && (
                  <Row icon="🏛️" color="#8FB0A0" label="Patrimonio V2 (anteprima)" sub="Decomposizione, snapshot, liquidità disponibile" onClick={() => navigate('/wealth-v2')} />
                )}
                {isFeatureEnabled('commitments', user) && (
                  <Row icon="📌" color="#88B0C0" label="Impegni fissi" sub="Abbonamenti, rate, ricorrenti e scadenze" onClick={() => navigate('/commitments')} />
                )}
                {isFeatureEnabled('monthly_plan_v2', user) && (
                  <Row icon="🗓️" color="#E6B95C" label="Piano mensile V2 (anteprima)" sub="Piano, consuntivo e previsione a confronto" onClick={() => navigate('/monthly-plan')} />
                )}
                {isFeatureEnabled('forecast_unified', user) && (
                  <Row icon="🧭" color="#8A9270" label="Forecast unificato (anteprima)" sub="Motori a confronto e backtest baseline" onClick={() => navigate('/forecast-v3')} />
                )}
              </MenuSection>
          </SettingsMenuResults>

          {/* Riga piatta di chiusura: versione e uscita, senza card attorno. */}
          <div className="flex items-center justify-between gap-3 px-1 pt-2">
            <button type="button" onClick={() => enterSub('versioni')}
              className="text-[12px] text-secondary text-left flex items-center gap-1.5">
              Sunny v{APP_VERSION}
              {APP_CHANNEL === 'beta' && (
                <span className="px-1.5 py-0.5 rounded-md bg-gold/15 text-gold text-[10px] font-semibold tracking-wide uppercase">beta</span>
              )}
              <span className="text-tertiary">· registro versioni</span>
            </button>
            <button type="button" onClick={onLogOut} className="text-[13px] font-semibold text-red flex-none">
              Esci
            </button>
          </div>

        </SettingsPane>
      )}

      <SettingsPane>
      {/* Legacy combined page (non-V2 menu routes "Generali" here) */}
      {sub === 'generali' && (
        <>
          <ManageHeader title="Generali" editMode={false} onBack={exitToMenu} onToggleEdit={() => {}} hideEdit />
          <div className="space-y-5 md:max-w-xl">
            <SettingsGroup title="Aspetto">{rowTheme}{rowUiVersion}</SettingsGroup>
            <SettingsGroup title="Funzionalità">{rowInvest}{rowIncludeInvest}{rowBudget}</SettingsGroup>
            <SettingsGroup title="Analisi e AI">{rowAiEnabled}{rowAiCoach}{blockDepth}</SettingsGroup>
            {notificationsGroup}
          </div>
        </>
      )}

      {/* Granular tabs — each shows only its own settings */}
      {sub === 'aspetto' && (
        <>
          <ManageHeader title="Aspetto" editMode={false} onBack={exitToMenu} onToggleEdit={() => {}} hideEdit />
          <div className="space-y-5 md:max-w-xl">
            <SettingsGroup title="Aspetto">{rowTheme}{rowUiVersion}</SettingsGroup>
          </div>
        </>
      )}

      {sub === 'budget' && (
        <>
          <ManageHeader title="Piano e budget" editMode={false} onBack={exitToMenu} onToggleEdit={() => {}} hideEdit />
          <div className="space-y-5 md:max-w-xl">
            <SettingsGroup title="Piano">{rowBudget}</SettingsGroup>
          </div>
        </>
      )}

      {sub === 'riserva' && (
        <>
          <ManageHeader title="Deposito di sicurezza" editMode={false} onBack={exitToMenu} onToggleEdit={() => {}} hideEdit />
          <div className="space-y-4 md:max-w-xl">
            <CashReserveEditor value={cashReserve} onSave={saveCashReserve} />
          </div>
        </>
      )}

      {sub === 'investimenti' && (
        <>
          <ManageHeader title="Investimenti" editMode={false} onBack={exitToMenu} onToggleEdit={() => {}} hideEdit />
          <div className="space-y-5 md:max-w-xl">
            <SettingsGroup title="Portafoglio">{rowInvest}{rowIncludeInvest}</SettingsGroup><AutomationSettings/>
          </div>
        </>
      )}

      {sub === 'ai' && (
        <>
          <ManageHeader title="AI abilitata" editMode={false} onBack={exitToMenu} onToggleEdit={() => {}} hideEdit />
          <div className="space-y-5 md:max-w-xl">
            <SettingsGroup title="Intelligenza artificiale">{rowAiEnabled}</SettingsGroup>
          </div>
        </>
      )}

      {sub === 'avanzate' && (
        <>
          <ManageHeader title="Analisi e AI" editMode={false} onBack={exitToMenu} onToggleEdit={() => {}} hideEdit />
          <div className="space-y-5 md:max-w-xl">
            <SettingsGroup title="Analisi avanzata">{rowAiCoach}{blockDepth}</SettingsGroup>
          </div>
        </>
      )}

      {sub === 'notifiche' && (
        <>
          <ManageHeader title="Notifiche" editMode={false} onBack={exitToMenu} onToggleEdit={() => {}} hideEdit />
          <div className="space-y-5 md:max-w-xl">
            {notificationsGroup ?? (
              <div className="bg-card rounded-2xl px-5 py-8 text-center text-secondary text-[13px]">
                Le notifiche non sono supportate su questo dispositivo.
              </div>
            )}
          </div>
        </>
      )}

      {sub === 'gestione' && (
        <>
          <ManageHeader title="Gestione" editMode={false} onBack={exitToMenu} onToggleEdit={() => {}} hideEdit />
          <div className="bg-card rounded-2xl divide-y divide-divider md:bg-transparent md:divide-y-0 md:grid md:grid-cols-2 md:gap-3">
            <Row icon="🏦" color="#6FA8DC" label="Gestisci conti" sub="Saldi iniziali, ordine" onClick={() => enterSub('accounts')} />
            <Row icon="🏷️" color="#8A9270" label="Gestisci categorie" sub="Icone, colori, tipo" onClick={() => enterSub('categories')} />
            {settingsLoaded && <Row icon="🏷️" color="#8A9270" label="Macrocategorie" sub="Raggruppa spese e investimenti" onClick={()=>enterSub('macros')}/> }
            {isAdmin&&<Row icon="🎨" color="#B5A8C8" label="Catalogo emoji (admin)" sub="Consulta e aggiungi emoji per tutti" onClick={()=>enterSub('emoji')}/>}
          </div>
        </>
      )}

      {sub === 'dati' && (
        <>
          <ManageHeader title="Dati" editMode={false} onBack={exitToMenu} onToggleEdit={() => {}} hideEdit />
          <div className="space-y-4 md:max-w-xl">
            <div className="bg-card rounded-2xl divide-y divide-divider">
              {onImport&&<button type="button" className="w-full text-left p-4 text-primary" onClick={onImport}>Importa un file CSV o Excel ↗</button>}
              <button onClick={exportJson}
                className="w-full flex items-center gap-3.5 p-4 text-left active:bg-card-hover first:rounded-t-2xl">
                <span className="w-9 h-9 rounded-full flex items-center justify-center text-base flex-shrink-0" style={{ backgroundColor: '#6FA8DC22' }}>📦</span>
                <div className="flex-1">
                  <p className="text-sm font-medium text-primary">Esporta JSON</p>
                  <p className="text-xs text-secondary">Transazioni, categorie e conti</p>
                </div>
                <span className="text-secondary text-sm">↓</span>
              </button>
              <button onClick={exportCsv}
                className="w-full flex items-center gap-3.5 p-4 text-left active:bg-card-hover last:rounded-b-2xl">
                <span className="w-9 h-9 rounded-full flex items-center justify-center text-base flex-shrink-0" style={{ backgroundColor: '#8A927022' }}>📄</span>
                <div className="flex-1">
                  <p className="text-sm font-medium text-primary">Esporta CSV</p>
                  <p className="text-xs text-secondary">Apribile in Excel o Fogli Google</p>
                </div>
                <span className="text-secondary text-sm">↓</span>
              </button>
            </div>

            {ui3 && <h2 className="ui31-settings-danger-heading">Suppressioni definitive</h2>}
            <div className="ui31-settings-danger bg-card rounded-2xl divide-y divide-divider">
              {confirmReset ? (
                <div className="p-4 space-y-3">
                  <p className="text-sm font-medium text-primary">Eliminare tutte le transazioni?</p>
                  <p className="text-xs text-secondary">Categorie e conti restano. Questa azione è irreversibile.</p>
                  <div className="flex gap-2">
                    <button onClick={() => setConfirmReset(false)}
                      className="flex-1 py-2.5 rounded-xl bg-elevated text-secondary text-sm font-medium">Annulla</button>
                    <button onClick={async () => { await onDeleteAll(); setConfirmReset(false); }}
                      className="flex-1 py-2.5 rounded-xl bg-red/15 text-red text-sm font-semibold">Elimina tutto</button>
                  </div>
                </div>
              ) : (
                <button onClick={() => setConfirmReset(true)}
                  className="w-full flex items-center gap-3.5 p-4 text-left active:bg-card-hover first:rounded-t-2xl">
                  <span className="w-9 h-9 rounded-full flex items-center justify-center text-base flex-shrink-0 bg-red/10">🗑</span>
                  <div className="flex-1">
                    <p className="text-sm font-medium text-red">Elimina transazioni</p>
                    <p className="text-xs text-secondary">Categorie e conti restano</p>
                  </div>
                </button>
              )}

              {confirmDeleteAccount ? (
                <div className="p-4 space-y-3">
                  <p className="text-sm font-medium text-primary">Eliminare definitivamente l'account?</p>
                  <p className="text-xs text-secondary">
                    Verranno cancellati tutti i tuoi dati e il tuo accesso. Irreversibile.
                  </p>
                  <div className="flex gap-2">
                    <button onClick={() => setConfirmDeleteAccount(false)} disabled={deletingAccount}
                      className="flex-1 py-2.5 rounded-xl bg-elevated text-secondary text-sm font-medium disabled:opacity-40">Annulla</button>
                    <button onClick={handleDeleteAccount} disabled={deletingAccount}
                      className="flex-1 py-2.5 rounded-xl bg-red/15 text-red text-sm font-semibold disabled:opacity-50">
                      {deletingAccount ? 'Eliminazione…' : 'Elimina account'}
                    </button>
                  </div>
                </div>
              ) : (
                <button onClick={() => { setConfirmDeleteAccount(true); setDeleteError(null); }}
                  className="w-full flex items-center gap-3.5 p-4 text-left active:bg-card-hover last:rounded-b-2xl">
                  <span className="w-9 h-9 rounded-full flex items-center justify-center text-base flex-shrink-0 bg-red/10">⚠️</span>
                  <div className="flex-1">
                    <p className="text-sm font-medium text-red">Elimina account</p>
                    <p className="text-xs text-secondary">Tutti i dati verranno rimossi</p>
                  </div>
                </button>
              )}
            </div>
            {deleteError && <p role="alert" className="text-xs text-red px-1">{deleteError}</p>}
          </div>
        </>
      )}

      {sub === 'accounts' && (
        <>
          <ManageHeader title="Conti" editMode={editMode} onBack={exitToGestione} onToggleEdit={toggleEditMode} />
          <div className="space-y-3 md:max-w-xl">
            <div className="bg-card rounded-2xl divide-y divide-divider">
              {liveAccounts.map((a) => (
                <ManageRow key={a.id} icon={a.icon} color={a.color} label={a.label}
                  sub={creditCardPolicyForMonth(a,new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit'}).format(new Date()))?.enabled?'Carta di credito · addebito mensile':a.excludeFromNetWorth ? 'Escluso dal patrimonio' : undefined}
                  editMode={false} selected={false}
                  showHandle={editMode}
                  isDragging={a.id === draggingId}
                  onClick={editMode ? undefined : () => openAccount(a)}
                  onHandlePointerDown={editMode ? (y) => startDrag('accounts', visibleAccounts.indexOf(a), y) : undefined}
                />
              ))}
            </div>
            {!editMode && (
              <button onClick={() => openAccount()}
                className="w-full py-3 rounded-2xl bg-card text-gold text-sm font-semibold active:bg-card-hover">
                + Aggiungi conto
              </button>
            )}
          </div>
        </>
      )}

      {sub==='emoji'&&isAdmin&&<><ManageHeader title="Catalogo emoji" editMode={false} onBack={exitToGestione} onToggleEdit={()=>{}} hideEdit/><EmojiCatalogManager/></>}
      {reorderError && (sub === 'accounts' || sub === 'categories') && <p role="alert" className="text-sm text-secondary">{reorderError}</p>}
      {sub === 'macros' && !settingsLoaded && <p role="status" className="text-sm text-secondary">Caricamento macrocategorie…</p>}
      {sub === 'macros' && settingsLoaded && <>
        <ManageHeader title="Macrocategorie" editMode={false} onBack={exitToGestione} onToggleEdit={()=>{}} hideEdit/>
        <p className="text-sm text-secondary">Crea le macrocategorie con nome, emoji e colore, scegliendo tra spese e investimenti. Le assegni creando o modificando una categoria dello stesso tipo.</p>
        <div className="space-y-3 md:max-w-xl">
          {(['expense','investment'] as const).map(kind=><section key={kind} aria-label={`Macrocategorie ${kind==='expense'?'spese':'investimenti'}`}>
            <p className="label-caps text-secondary px-1 mb-2">{kind==='expense'?'Spese':'Investimenti'}</p>
            <div className="bg-card rounded-2xl divide-y divide-divider">
              {macroCategories.filter(m=>macroKind(m)===kind).map(m=><ManageRow key={m.id} icon={m.icon} color={m.color} label={m.label} sub={`${categories.filter(c=>resolveMacroId(c,macroCategories)===m.id).length} categorie`} editMode={false} selected={false} onClick={()=>openMacro(m)}/>)}
            </div>
            {!macroCategories.some(m=>macroKind(m)===kind)&&macroCategories.length>0&&<p className="text-xs text-secondary px-1">Nessuna macrocategoria {kind==='expense'?'di spesa':'di investimento'}.</p>}
          </section>)}
          {macroCategories.length===0&&<p className="text-sm text-secondary">Nessuna macrocategoria creata.</p>}
          <button type="button" className="w-full py-3 rounded-2xl bg-card text-gold text-sm font-semibold" onClick={()=>openMacro()}>+ Aggiungi macrocategoria</button>
        </div>
      </>}
      {sub === 'categories' && (
        <>
          <ManageHeader title="Categorie" editMode={editMode} onBack={exitToGestione} onToggleEdit={toggleEditMode} />
          <div className="space-y-4 md:max-w-xl">
            {TYPE_ORDER.filter(k => k !== 'transfer').map(k => {
              const items = liveCats(k);
              const baseItems = catsByKind(k);
              return (
                <div key={k}>
                  <div className="flex items-center mb-2 px-1 gap-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider flex-1" style={{ color: typeColor(k, theme) }}>
                      {TYPE_META[k].label}
                    </p>
                  </div>
                  {items.length > 0 && (
                    <div className="bg-card rounded-2xl divide-y divide-divider">
                      {items.map((c) => (
                        <ManageRow key={c.id} icon={c.icon} color={c.color} label={c.label} sub={macroCategories.find(m=>m.id===resolveMacroId(c,macroCategories))?.label}
                          editMode={false} selected={false}
                          showHandle={editMode}
                          isDragging={c.id === draggingId}
                          onClick={editMode ? undefined : () => openCategory(c)}
                          onHandlePointerDown={editMode ? (y) => startDrag(k, baseItems.indexOf(c), y) : undefined}
                        />
                      ))}
                    </div>
                  )}
                  {!editMode && (
                    <button onClick={() => openCategory(undefined, k)}
                      className="w-full mt-2 py-3 rounded-2xl bg-card text-gold text-sm font-semibold active:bg-card-hover">
                      + Aggiungi {TYPE_META[k].label.toLowerCase()}
                    </button>
                  )}
                </div>
              );
            })}
            {!editMode && <ArchivedCategories categories={categories} onRestore={restoreCategory} />}
          </div>
        </>
      )}

      {sub === 'info' && (
        <>
          <ManageHeader title="Come funziona" editMode={false} onBack={exitToMenu} onToggleEdit={() => {}} hideEdit />
          <div className="space-y-3">
            <p className="text-[13px] text-secondary px-1 leading-relaxed">
              Sunny non indovina nulla: ogni numero nasce dai tuoi movimenti. Ecco, in parole semplici, come vengono calcolate le cose principali.
            </p>
            <InfoBlock icon="💰" title="Patrimonio netto">
              È la somma dei saldi di tutti i conti (liquidità) più, se hai attivato l'opzione in Generali, il capitale investito. In formula: <b>liquidità + investito</b>.
            </InfoBlock>
            <InfoBlock icon="🏦" title="Saldo di un conto">
              Parte dal <b>saldo iniziale</b> che imposti e poi applica tutta la storia: <b>+ entrate − uscite − investimenti partiti da quel conto ± trasferimenti</b>. La liquidità totale è la somma dei saldi di tutti i conti.
            </InfoBlock>
            <InfoBlock icon="📈" title="Capitale investito">
              È la somma di tutte le transazioni di tipo "investimento", più l'eventuale <b>capitale già investito</b> impostato nelle categorie di investimento (quello che avevi prima di usare Sunny).
            </InfoBlock>
            <InfoBlock icon="✨" title="Risparmio del periodo">
              <b>Entrate − Uscite − Investimenti</b>. Attenzione: anche gli investimenti vengono sottratti, quindi il risparmio può essere negativo pur avendo entrate maggiori delle uscite (i soldi non sono spariti, sono investiti). In quel caso compare un "!".
            </InfoBlock>
            <InfoBlock icon="🔮" title="Previsione di fine mese">
              Le <b>uscite previste</b> separano due cose: le <b>spese variabili</b> e quelle <b>ricorrenti</b>. Per le variabili stimiamo i giorni che restano combinando la tua <b>media di spesa variabile</b> (mesi recenti, più la media di questo stesso mese negli anni scorsi quando ci sono abbastanza dati) con il <b>ritmo effettivo di questo mese</b>: a inizio mese conta soprattutto la media, col passare dei giorni conta sempre più quanto stai spendendo davvero. Alle variabili aggiungiamo poi <b>esplicitamente le spese ricorrenti ancora in arrivo</b> entro fine mese (così un addebito fisso non ancora pagato, come l'affitto, è sempre incluso). Il totale non scende mai sotto quanto hai già speso. Se non c'è storico, si riproietta semplicemente il ritmo attuale. Le <b>entrate previste</b> sono la cifra più alta tra quanto hai già incassato e quanto incassi di solito (lo stipendio spesso arriva tutto insieme). Il risparmio stimato è <b>entrate previste − uscite previste − investimenti previsti</b>. La stessa formula è usata sia negli Insight sia nei Consigli del Budget, così non si contraddicono. Una <b>spesa eccezionale</b> (un acquisto grosso e occasionale) viene smussata, così un singolo mese fuori scala non gonfia la media. La stessa stima è calcolata anche <b>per ogni categoria di spesa</b>: nel Budget vedi "Stima fine mese ~€…" sotto ogni voce, con un avviso se supererà il limite.
            </InfoBlock>
            <InfoBlock icon="📊" title="Media storica e proiezioni">
              Quando parliamo di "media" intendiamo la media mensile sugli <b>ultimi mesi con dati</b> (di solito gli ultimi 3): i mesi vuoti non abbassano la media. La proiezione annuale è semplicemente la media mensile × 12.
            </InfoBlock>
            <InfoBlock icon="📈" title="Tendenze">
              Confrontiamo i valori mese per mese e guardiamo se, nel complesso, salgono o scendono in modo costante. Per restare attuali consideriamo solo gli <b>ultimi ~18 mesi</b>: abitudini molto vecchie non sono rappresentative di oggi.
            </InfoBlock>
            <InfoBlock icon="🗓️" title="Stagionalità e anno-su-anno">
              Confrontiamo lo stesso mese in anni diversi (entro 18 mesi) per cogliere i periodi in cui una categoria sale di solito (es. regali a dicembre). Se la spesa media in quel mese supera di almeno il 40% la tua media mensile per quella categoria, te lo segnaliamo — e ne teniamo conto nel budget suggerito.
            </InfoBlock>
            <InfoBlock icon="🎯" title="Budget suggerito">
              Parte dalla media mensile degli ultimi ~3 mesi per categoria, arrotondata. Se il mese corrente è storicamente più pesante per una categoria, il suggerimento viene <b>alzato al livello stagionale</b>.
            </InfoBlock>
          </div>
        </>
      )}

      {sub === 'versioni' && (
        <>
          <ManageHeader title="Registro versioni" editMode={false} onBack={exitToMenu} onToggleEdit={() => {}} hideEdit />
          <div className="space-y-3">
            {APP_CHANNEL === 'beta' && (
              <div className="glass-card rounded-2xl px-4 py-3 flex items-start gap-2.5 border border-gold/15">
                <span className="text-gold">🧪</span>
                <p className="text-[13px] text-secondary leading-snug">
                  Versione <b className="text-primary">beta</b>: l'app è ancora in sviluppo e queste versioni non sono ancora ufficiali.
                </p>
              </div>
            )}
            {VERSIONS.map(v => (
              <div key={v.version} className="bg-card rounded-2xl p-4">
                <div className="flex items-baseline gap-2 mb-2">
                  <span className="text-sm font-bold text-primary">v{v.version}</span>
                  <span className="text-[13px] text-primary flex-1">{v.title}</span>
                  <span className="text-[11px] text-secondary balance-num">{v.date}</span>
                </div>
                <ul className="space-y-1.5">
                  {v.changes.map((c, i) => (
                    <li key={i} className="flex gap-2 text-[13px] text-secondary leading-snug">
                      <span className="text-gold flex-shrink-0">·</span>
                      <span>{c}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </>
      )}

      {sub === 'shortcut' && (
        <>
          <ManageHeader title="Comandi rapidi e Apple Pay" editMode={false} onBack={exitToMenu} onToggleEdit={() => {}} hideEdit />
          <ExpenseShortcutSection />
        </>
      )}

      </SettingsPane>
      <EditDefSheet
        entity={editing?.kind==='macro'?'macro':undefined}
        open={!!editing}
        draft={editing?.draft ?? null}
        withKind={editing?.kind === 'category' && (editing?.withKind ?? true)}
        canDelete={!editing?.isNew}
        showFundType={detailedInvestments}
        showFinancing={isFeatureEnabled('expense_financing', user)}
        onSave={save}
        onDelete={remove}
        onClose={() => setEditing(null)}
      />

      <FeedbackSheet open={feedbackOpen} user={user} onClose={() => setFeedbackOpen(false)} />
    </div>
  );
}

function SettingsPane({children,menu=false}:{children:ReactNode;menu?:boolean}) {
  return useUiVersion()==='3.0' ? <div className={menu?'ui-settings-menu space-y-6':'ui-settings-detail space-y-6'}>{children}</div> : <>{children}</>;
}

function ManageHeader({ title, editMode, onBack, onToggleEdit, hideEdit, deleteCount, onDelete }: {
  title: string; editMode: boolean; onBack: () => void; onToggleEdit: () => void;
  hideEdit?: boolean; deleteCount?: number; onDelete?: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const ui3 = useUiVersion() === '3.0';
  const header=useSettingsHeader();
  useEffect(() => { if (!editMode || (deleteCount ?? 0) === 0) setConfirming(false); }, [editMode, deleteCount]);

  if(header)return null;
  return (
    <div className="flex items-center gap-2">
      <button onClick={onBack} aria-label="Indietro"
        className={ui3 ? 'ui-back' : 'w-9 h-9 -ml-2 flex items-center justify-center text-secondary active:text-primary'}>
        {ui3 ? '‹ Indietro' : <ChevronLeft />}
      </button>
      <h1 className="text-2xl font-bold text-primary tracking-[-0.03em] flex-1">{title}</h1>
      {!hideEdit && editMode && onDelete && (deleteCount ?? 0) > 0 && (
        confirming
          ? <button onClick={() => { onDelete(); setConfirming(false); }}
              className="text-sm font-semibold text-[#E08B8B] px-2.5 py-1 rounded-xl bg-[#E08B8B]/10">
              Conferma ({deleteCount})
            </button>
          : <button onClick={() => setConfirming(true)}
              className="text-sm font-medium text-[#E08B8B] px-2 py-1">
              Elimina ({deleteCount})
            </button>
      )}
      {!hideEdit && (
        <button onClick={onToggleEdit} className="text-sm font-medium text-gold px-1">
          {editMode ? 'Fine' : 'Riordina'}
        </button>
      )}
    </div>
  );
}

function ManageRow({ icon, color, label, sub, editMode, selected, onClick, showHandle, isDragging, onHandlePointerDown }: {
  icon: string; color: string; label: string; sub?: string;
  editMode: boolean; selected: boolean;
  onClick?: () => void;
  showHandle?: boolean;
  isDragging?: boolean;
  onHandlePointerDown?: (clientY: number) => void;
}) {
  return (
    <div
      role={onClick?'button':undefined} tabIndex={onClick?0:undefined}
      onKeyDown={e=>{if(onClick&&e.target===e.currentTarget&&(e.key==='Enter'||e.key===' ')){e.preventDefault();onClick();}}}
      onClick={onClick}
      className={`ui-settings-row w-full flex items-center gap-3.5 p-3.5 text-left transition-all first:rounded-t-2xl last:rounded-b-2xl select-none
        ${onClick ? 'cursor-pointer active:bg-card-hover' : 'cursor-default'}
        ${isDragging ? 'opacity-40' : ''}`}
    >
      {showHandle && (
        <span
          className="w-7 h-7 flex items-center justify-center text-secondary/50 flex-shrink-0 cursor-grab active:cursor-grabbing"
          style={{ touchAction: 'none' }}
          onPointerDown={e => { e.preventDefault(); onHandlePointerDown?.(e.clientY); }}
        >
          <GripIcon />
        </span>
      )}
      {editMode && (
        <span className={`w-5 h-5 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-colors ${selected ? 'bg-gold border-gold' : 'border-divider'}`}>
          {selected && <span className="text-bg text-xs font-bold">✓</span>}
        </span>
      )}
      <span className="w-9 h-9 rounded-full flex items-center justify-center text-base flex-shrink-0" style={{ backgroundColor: color + '22' }}>{icon}</span>
      <span className="flex-1 min-w-0">
        <span className="ui-settings-label block text-[15px] font-medium text-primary truncate">{label}</span>
        {sub && <span className="ui-settings-caption block text-[11px] text-tertiary mt-0.5">{sub}</span>}
      </span>
      {!!onClick && !showHandle && <ChevronRight />}
    </div>
  );
}

function InfoBlock({ icon, title, children }: { icon: string; title: string; children: React.ReactNode }) {
  return (
    <div className="bg-card rounded-2xl p-4 flex gap-3.5">
      <span className="w-9 h-9 rounded-full flex items-center justify-center text-base flex-shrink-0" style={{ backgroundColor: 'rgba(136,176,192,0.14)' }}><SystemIcon icon={icon}/></span>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-primary mb-1">{title}</p>
        <p className="text-[13px] text-secondary leading-relaxed">{children}</p>
      </div>
    </div>
  );
}

function SettingsGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="label-caps text-secondary mb-2 px-1">{title}</p>
      <div className="bg-card rounded-2xl divide-y divide-divider overflow-hidden">{children}</div>
    </div>
  );
}

const DEPTH_LABEL: Record<string, string> = {
  minimal: 'Essenziale', medium: 'Media', advanced: 'Avanzata',
};

/** Una voce corrisponde alla ricerca se il testo compare in etichetta o
 *  sottotitolo. Il filtro è qui e non nel chiamante perché le voci sono JSX:
 *  la sezione le legge dalle props dei figli e sparisce se non ne resta nessuna. */
function matchesQuery(child: ReactNode, q: string, group = '', ui3 = false): boolean {
  if (!q) return true;
  if (!isValidElement(child)) return false;
  const p = child.props as { label?: string; sub?: string };
  if (ui3) return matchesSettingsQuery(p.label ?? '', p.sub, group, q);
  const hay = `${p.label ?? ''} ${p.sub ?? ''}`.toLowerCase();
  return hay.includes(q.trim().toLowerCase());
}

function MenuSection({ title, query = '', children }: { title: string; query?: string; children: React.ReactNode }) {
  const ui3 = useUiVersion() === '3.0';
  const visible = Children.toArray(children).filter((c: ReactNode) => matchesQuery(c, query, title, ui3));
  if (visible.length === 0) return null;
  return (
    <section className="ui31-settings-group" aria-label={title}>
      <h2 className="label-caps text-secondary mb-2 px-1">{title}</h2>
      <div className="glass-card rounded-[20px] shadow-elev-1 divide-y divide-divider overflow-hidden">
        {visible}
      </div>
    </section>
  );
}

/** Riga di menu: icona 32px, etichetta 14.5, sottotitolo 11.5. A destra il
 *  valore corrente quando c'è ("Profondità delle analisi → Avanzata ›"). */
function Row({ icon, color, label, sub, value, onClick }: {
  icon: string; color: string; label: string; sub?: string; value?: string; onClick: () => void;
}) {
  return (
    <button onClick={onClick}
      className="ui-settings-row w-full flex items-center gap-3 px-4 py-3 text-left transition-colors active:bg-card-hover">
      <span className="w-8 h-8 rounded-[11px] flex items-center justify-center text-base flex-none"
        style={{ backgroundColor: color + '26' }}><SystemIcon icon={icon}/></span>
      <span className="flex-1 min-w-0">
        <span className="ui-settings-label block text-[14.5px] text-primary truncate">{label}</span>
        {sub && <span className="ui-settings-caption block text-[11.5px] text-tertiary truncate">{sub}</span>}
      </span>
      {value && <span className="text-[12.5px] text-secondary flex-none">{value}</span>}
      <ChevronRight />
    </button>
  );
}

/** Riga con interruttore inline: pista 42×25, pallino 21, acceso oro. */
function SwitchRow({ icon, color, label, sub, on, onToggle }: {
  icon: string; color: string; label: string; sub?: string; on: boolean; onToggle: () => void;
}) {
  const ui3=useUiVersion()==='3.0';
  return (
    <div className="ui-settings-row w-full flex items-center gap-3 px-4 py-3">
      <span className="w-8 h-8 rounded-[11px] flex items-center justify-center text-base flex-none"
        style={{ backgroundColor: color + '26' }}><SystemIcon icon={icon}/></span>
      <span className="flex-1 min-w-0">
        <span className="ui-settings-label block text-[14.5px] text-primary truncate">{label}</span>
        {sub && <span className="ui-settings-caption block text-[11.5px] text-tertiary truncate">{sub}</span>}
      </span>
      <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onToggle}
        className={ui3 ? 'ui-toggle' : `w-[42px] h-[25px] rounded-full flex-none transition-colors relative ${on ? 'bg-gold' : 'progress-track'}`}>
        <span className={`absolute top-0.5 w-[21px] h-[21px] rounded-full transition-all ${
          on ? 'left-[19px] bg-[color:var(--accent-on)]' : 'left-0.5 bg-secondary'}`} />
      </button>
    </div>
  );
}

function ToggleRow({ icon, label, sub, on, onToggle }: {
  icon: string; label: string; sub: string; on: boolean; onToggle: () => void;
}) {
  const ui3=useUiVersion()==='3.0';
  return (
    <div className="flex items-center gap-3.5 p-4">
      <span className="text-2xl"><SystemIcon icon={icon}/></span>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-primary">{label}</p>
        <p className="text-xs text-secondary">{sub}</p>
      </div>
      <button
        onClick={onToggle}
        role={ui3 ? 'switch' : undefined} aria-checked={ui3 ? on : undefined}
        className={ui3 ? 'ui-toggle' : `relative flex-shrink-0 w-[46px] h-[26px] rounded-full transition-colors duration-200 ${on ? 'bg-gold' : 'bg-secondary/25'}`}
        aria-label={label}
      >
        <span className={`absolute left-0 top-[3px] w-5 h-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${on ? 'translate-x-[23px]' : 'translate-x-[3px]'}`} />
      </button>
    </div>
  );
}

function testReason(reason?: string): string {
  switch (reason) {
    case 'not-deployed': return 'Il server non è ancora pronto (deploy delle funzioni in corso). Riprova più tardi.';
    case 'no-tokens':    return 'Nessun dispositivo registrato. Riattiva le notifiche e riprova.';
    case 'network':      return 'Niente rete. Controlla la connessione e riprova.';
    default:             return 'Invio non riuscito. Riprova tra poco.';
  }
}

function pushReason(reason: string): string {
  switch (reason) {
    case 'denied':      return 'Permesso negato. Abilita le notifiche dalle impostazioni del browser.';
    case 'unsupported': return 'Notifiche non supportate qui. Su iPhone installa prima l\'app sulla schermata Home.';
    case 'no-vapid':    return 'Configurazione push non ancora pronta. Riprova più tardi.';
    case 'no-token':    return 'Non è stato possibile registrare il dispositivo. Riprova.';
    default:            return 'Attivazione non riuscita. Riprova.';
  }
}

function ChevronLeft() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
}

function ChevronRight() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-secondary flex-shrink-0">
      <path d="M9 18l6-6-6-6" />
    </svg>
  );
}

function GripIcon() {
  return (
    <svg width="14" height="16" viewBox="0 0 14 16" fill="currentColor">
      <circle cx="4" cy="3" r="1.5"/>
      <circle cx="10" cy="3" r="1.5"/>
      <circle cx="4" cy="8" r="1.5"/>
      <circle cx="10" cy="8" r="1.5"/>
      <circle cx="4" cy="13" r="1.5"/>
      <circle cx="10" cy="13" r="1.5"/>
    </svg>
  );
}

/** Importi proposti: coprono i casi tipici senza costringere a digitare. */
const RESERVE_PRESETS = [0, 500, 1000, 2000];

/**
 * Editor del deposito di sicurezza.
 *
 * Il campo resta LOCALE mentre si digita (l'anteprima risponde subito) e salva
 * in debounce; il valore persistito resta la fonte di verità e riallinea il
 * campo quando cambia da fuori (primo snapshot, altro dispositivo).
 */
function CashReserveEditor({ value, onSave }: { value: number; onSave: (v: number) => void }) {
  const [draft, setDraft] = useCashReserveDraft(value, onSave);

  return (
    <>
      <div className="glass-card rounded-[20px] shadow-elev-1 p-5">
        <label htmlFor="cash-reserve" className="label-caps text-secondary block mb-3">
          Quanto tenere sempre da parte
        </label>
        <div className="relative">
          <span className="absolute left-4 top-1/2 -translate-y-1/2 text-secondary text-lg">€</span>
          <input id="cash-reserve" type="number" inputMode="decimal" min={0} step={50} value={draft}
            onChange={e => setDraft(Math.max(0, Number(e.target.value) || 0))}
            className="w-full bg-elevated rounded-2xl pl-9 pr-4 py-3.5 text-[22px] font-bold text-primary
                       balance-num outline-none focus:ring-1 focus:ring-gold/40" />
        </div>

        <div className="flex gap-2 mt-3">
          {RESERVE_PRESETS.map(v => (
            <button key={v} type="button" onClick={() => setDraft(v)}
              className={`flex-1 py-2 rounded-xl text-[12.5px] font-semibold transition-colors ${
                draft === v ? 'bg-primary text-bg' : 'bg-elevated text-secondary'}`}>
              {v === 0 ? 'Nessuno' : `${v.toLocaleString('it-IT')} €`}
            </button>
          ))}
        </div>
      </div>

      <div className="glass-card rounded-[20px] p-5">
        <p className="text-[13.5px] text-primary leading-relaxed">
          È il cuscinetto che non vuoi toccare. Viene <b>sottratto dalla liquidità libera</b> in
          home, insieme alle uscite già programmate: il numero in cima diventa quello che puoi
          spendere <i>davvero</i>, senza intaccare il deposito.
        </p>
        <p className="text-[12.5px] text-secondary leading-relaxed mt-3">
          Non blocca niente e non sposta soldi: nessun conto viene toccato, e il patrimonio non
          cambia. Cambia solo quanto Sunny ti dice che puoi spendere.
        </p>
        <p className="text-[12.5px] text-secondary leading-relaxed mt-3">
          A <span className="text-primary font-medium">Nessuno</span> il deposito è spento e la
          liquidità libera torna a essere la sola liquidità meno gli impegni del mese.
        </p>
      </div>
    </>
  );
}
