import {useInvestmentAutomation,InvestmentAutomation} from '../../features/investments/useInvestmentAutomation';
import { legacyMacroDefinitions } from '../macroCategories';
import { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef, ReactNode } from 'react';
import { httpsCallable } from 'firebase/functions';
import { User } from 'firebase/auth';
import { auth, db, functions } from '../../lib/firebase';
import { MacroCategoryDef, CategoryDef, AccountDef, ApplePayCardMapping } from '../../types';
import { DEFAULT_CATEGORIES, DEFAULT_ACCOUNTS, FALLBACK_CATEGORY, FALLBACK_ACCOUNT, SYSTEM_CATEGORIES } from '../../defaults';
import { canUseDetailedInvestments } from '../featureFlags';
import { applyInvestmentValues, saveManualInvestmentValue, useLegacyInvestmentValues, type ValueEditRevision } from '../../features/investments/legacyInvestmentValues';
import { settingsError, watchSettings, type SettingsSession } from './settingsSession';
import type { SettingsChange } from '../../../../functions/src/domain/settingsChanges';

type Theme = 'dark' | 'light';
export type ThemePreference = Theme | 'system';
export type InsightDepth = 'minimal' | 'medium' | 'advanced';

interface SettingsValue {
  investmentAutomation?: InvestmentAutomation;
  macroCategories: MacroCategoryDef[];
  categories: CategoryDef[];
  accounts: AccountDef[];
  applePayCardMappings: ApplePayCardMapping[];
  visibleCategories: CategoryDef[];
  visibleAccounts: AccountDef[];
  reminders?: Record<string, boolean>;
  saveReminder: (key: string, value: boolean) => void;
  theme: Theme;
  themePreference: ThemePreference;
  includeInvestments: boolean;
  enableInvestments: boolean;
  enableBudget: boolean;
  insightDepth: InsightDepth;
  aiEnabled: boolean;
  aiCoachWidgetEnabled: boolean;
  cashReserve: number;
  homeOrder: string[];
  detailedInvestments: boolean;
  settingsLoaded: boolean;
  investmentValuesReady: boolean;
  legacySettings: boolean;
  settingsStatus: SettingsSession['status'];
  settingsRevision: number;
  settingsMessage?: string;
  retrySettings: () => void;
  dismissSettingsMessage: () => void;
  changeSettings: (changes: SettingsChange[], expectedRevision?: number) => Promise<void>;
  getCat: (id: string) => CategoryDef;
  getAcc: (id: string) => AccountDef;
  restoreCategory: (id: string) => Promise<void>;
  saveApplePayCardMapping: (mapping: ApplePayCardMapping, onlyIfMissing?: boolean) => void;
  removeApplePayCardMapping: (cardKey: string) => void;
  saveTheme: (t: ThemePreference) => void;
  saveIncludeInvestments: (v: boolean) => void;
  saveEnableInvestments: (v: boolean) => void;
  saveEnableBudget: (v: boolean) => void;
  saveInsightDepth: (v: InsightDepth) => void;
  saveAiEnabled: (v: boolean) => void;
  saveAiCoachWidgetEnabled: (v: boolean) => void;
  saveCashReserve: (v: number) => void;
  saveHomeOrder: (order: string[]) => void;
  investmentValueRevision: (id: string) => ValueEditRevision;
  saveCurrentValue: (categoryId: string, value: number, expected: ValueEditRevision) => Promise<void>;
}

const SettingsContext = createContext<SettingsValue | null>(null);
const THEME_KEY = 'sunny-theme';
const writeSettings = () => httpsCallable<Record<string, unknown>, { revision?: number }>(functions, 'manageSettings', { timeout: 12000 });
const emptyData: Record<string, unknown> = {};
const list = <T,>(value: unknown, fallback: T[]): T[] => Array.isArray(value) ? value : fallback;
const noMappings: ApplePayCardMapping[] = [];
const defaultOrder: string[] = [];

// Default theme follows the OS unless the user has saved an explicit preference.
function systemTheme(): Theme {
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return 'dark';
}

// Last applied theme, cached locally so the next launch can paint the saved mode
// synchronously (before the cloud settings round-trip) — no light/dark flash.
function initialTheme(uid?: string): ThemePreference {
  try {
    const saved = uid ? localStorage.getItem(THEME_KEY + ':' + uid) : null;
    if (saved === 'light' || saved === 'dark') return saved;
  } catch { /* ignore */ }
  return 'system';
}

export function SettingsProvider({ user, children }: { user: User | null; children: ReactNode }) {
  // Isolate live refs, in-flight operations, and rendered data on identity changes.
  return <SettingsForUser key={user?.uid ?? ''} user={user}>{children}</SettingsForUser>;
}

function SettingsForUser({ user, children }: { user: User | null; children: ReactNode }) {
  const uid = user?.uid;
  const investmentAutomation = useInvestmentAutomation(user, db);
  const legacyValues = useLegacyInvestmentValues(db, uid);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<SettingsSession>({ status: uid ? 'loading' : 'unauthenticated' });
  const [writeError, setWriteError] = useState<string>();
  const live = useRef<{ token: symbol; state: SettingsSession }>();
  const [cachedTheme] = useState(() => initialTheme(uid));
  const lastConfirmed = useRef<Pick<SettingsSession, 'data' | 'revision'>>({});
  const [deviceTheme, setDeviceTheme] = useState(systemTheme);
  const data = state.data ?? emptyData;
  const settingsRevision = state.revision ?? 0;
  const categories = list(data.categories, DEFAULT_CATEGORIES);
  const accounts = list(data.accounts, DEFAULT_ACCOUNTS);
  const macroCategories = useMemo(() => list<MacroCategoryDef>(data.macroCategories, legacyMacroDefinitions(categories)), [data.macroCategories, categories]);
  const applePayCardMappings = useMemo(() => list(data.applePayCardMappings, noMappings).filter(m =>
    m && typeof m.cardKey === 'string' && typeof m.cardLabel === 'string' && typeof m.accountId === 'string'),
  [data.applePayCardMappings]);
  const cloudTheme = data.theme === 'light' || data.theme === 'dark' ? data.theme : 'system';
  const themePreference = state.data ? cloudTheme : cachedTheme;
  const theme = themePreference === 'system' ? deviceTheme : themePreference;
  const includeInvestments = data.includeInvestments !== false;
  const enableInvestments = data.enableInvestments !== false;
  const enableBudget = data.enableBudget !== false;
  const insightDepth = data.insightDepth === 'minimal' || data.insightDepth === 'advanced' ? data.insightDepth : 'medium';
  const aiEnabled = data.aiEnabled === true;
  const aiCoachWidgetEnabled = data.aiCoachWidgetEnabled === true;
  const cashReserve = typeof data.cashReserve === 'number' && Number.isFinite(data.cashReserve) && data.cashReserve >= 0 ? data.cashReserve : 0;
  const homeOrder = useMemo(() => list(data.homeOrder, defaultOrder).filter(x => typeof x === 'string'), [data.homeOrder]);

  useEffect(() => {
    document.documentElement.classList.toggle('light', theme === 'light');
    if (state.status === 'ready') {
      try {
        localStorage.setItem(THEME_KEY, themePreference);
        if (uid) localStorage.setItem(THEME_KEY + ':' + uid, themePreference);
      } catch { /* paint cache only */ }
    }
  }, [theme, themePreference, state.status, uid]);

  useEffect(() => {
    if (!window.matchMedia) return;
    const media = window.matchMedia('(prefers-color-scheme: light)');
    const update = () => setDeviceTheme(media.matches ? 'light' : 'dark');
    update();
    if (media.addEventListener) {
      media.addEventListener('change', update);
      return () => media.removeEventListener('change', update);
    }
    media.addListener(update);
    return () => media.removeListener(update);
  }, []);

  useEffect(() => {
    if (!uid) return;
    setWriteError(undefined);
    const token = Symbol();
    live.current = { token, state: { status: 'loading' } };
    const stop = watchSettings(db, uid,
      () => writeSettings()({ action: 'initialize', sessionUid: uid }),
      () => live.current?.token === token && auth.currentUser?.uid === uid,
      next => {
        if (next.status === 'ready') lastConfirmed.current = { data: next.data, revision: next.revision };
        live.current = { token, state: next };
        setState(next);
      }, lastConfirmed.current);
    const reconnect = () => {
      if (live.current?.state.status === 'offline') setAttempt(n => n + 1);
    };
    window.addEventListener('online', reconnect);
    return () => { live.current = undefined; stop(); window.removeEventListener('online', reconnect); };
  }, [uid, attempt]);

  const assertWritable = useCallback((revision: number) => {
    const session = live.current;
    if (!uid || auth.currentUser?.uid !== uid || !session) throw Error('La sessione è cambiata.');
    if (session.state.status !== 'ready' || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      throw Error('Attendi la sincronizzazione delle impostazioni con il server.');
    }
    if (revision !== session.state.revision) throw Error('Le impostazioni sono cambiate. Riapri la modifica e riprova.');
    return session.token;
  }, [uid]);

  const changeSettings = useCallback(async (changes: SettingsChange[], expectedRevision = settingsRevision) => {
    const token = assertWritable(expectedRevision);
    await writeSettings()({ action: 'edit', sessionUid: uid, expectedRevision, changes });
    if (auth.currentUser?.uid !== uid || live.current?.token !== token) throw Error('La sessione è cambiata.');
  }, [assertWritable, settingsRevision, uid]);

  const reportSave = useCallback((changes: SettingsChange[]) => {
    const session = live.current?.token;
    setWriteError(undefined);
    void changeSettings(changes).catch(error => {
      if (live.current?.token === session) setWriteError(settingsError(error));
    });
  }, [changeSettings]);

  const restoreCategory = (id: string) => changeSettings([{ action: 'unarchive', field: 'categories', id }]);
  const saveApplePayCardMapping = ({ cardKey, ...values }: ApplePayCardMapping, onlyIfMissing = false) => {
    const existing = applePayCardMappings.some(m => m.cardKey === cardKey);
    if (existing && onlyIfMissing) return;
    reportSave([{ action: onlyIfMissing ? 'addIfMissing' : existing ? 'edit' : 'add', field: 'applePayCardMappings', id: cardKey, values }]);
  };
  const removeApplePayCardMapping = (id: string) => reportSave([{ action: 'remove', field: 'applePayCardMappings', id }]);
  const setPreference = (field: string, value: unknown) => reportSave([{ action: 'set', field, value }]);

  // Non-archived subsets — what pickers, management lists, budget rows, the
  // investment allocation and the forecast/insight inputs should enumerate.
  // The full `categories`/`accounts` arrays stay the source of truth (editing +
  // getCat/getAcc, which must still resolve archived entries for history).
  const effectiveCategories = useMemo(() => applyInvestmentValues(categories, legacyValues.values).map(c => {
    const p = investmentAutomation.positions[c.id];
    if (!p) return c;
    return { ...c, fundType: p.state.components[0]?.instrument.assetClass ?? c.fundType,
      currentValue: Number(p.manualValue?.valueEUR ?? p.valuation.valueEUR), lastValueUpdate: p.manualValue?.date ?? p.valuation.asOf.slice(0, 10),
      valuationInfo: { costKnown: p.valuation.costEUR !== null, costEUR: p.valuation.costEUR, quantityEstimated: p.valuation.unitsEstimated,
        status: p.status, tfrValueEUR: p.valuation.tfrValueEUR, tfrStatus: p.valuation.tfrStatus, pendingEUR: p.state.pendingEUR, tfrPaidEUR: p.state.tfrPaidEUR } };
  }), [categories, legacyValues.values, investmentAutomation.positions]);
  const visibleCategories = useMemo(() => effectiveCategories.filter(c => !c.archived), [effectiveCategories]);
  const visibleAccounts = useMemo(() => accounts.filter(a => !a.archived), [accounts]);

  const detailedInvestments = canUseDetailedInvestments(user);

  const investmentValueRevision = (id: string): ValueEditRevision => ({
    settingsRevision, linked: !!investmentAutomation.positions[id],
    valueRevision: investmentAutomation.positions[id]?.revision ?? legacyValues.values.get(id)?.revision ?? 0,
  });
  const saveCurrentValue: SettingsValue['saveCurrentValue'] = async (categoryId, value, expected) => {
    const token = assertWritable(expected.settingsRevision);
    const date = new Date().toISOString().slice(0, 10);
    if (!Number.isFinite(value) || value < 0 || value > 1e12) throw Error('Controvalore non valido.');
    const linked = investmentAutomation.positions[categoryId];
    if (!!linked !== expected.linked) throw Error('La posizione è cambiata. Riapri la modifica e riprova.');
    if (linked) {
      await investmentAutomation.call({ action: 'manualValue', categoryId, expectedRevision: expected.valueRevision, valueEUR: String(value), date });
      return;
    }
    if (!uid || !legacyValues.ready) throw Error('Attendi la sincronizzazione del controvalore.');
    await saveManualInvestmentValue(db, uid, categoryId, value, date, expected,
      () => auth.currentUser?.uid === uid && live.current?.token === token);
  };

  // System categories (realized gain/loss) resolve for display everywhere but
  // never appear in user lists and are never persisted.
  const getCat = useCallback(
    (id: string) =>
      effectiveCategories.find(c => c.id === id)
      ?? SYSTEM_CATEGORIES.find(c => c.id === id)
      ?? FALLBACK_CATEGORY(id),
    [effectiveCategories],
  );
  const getAcc = useCallback(
    (id: string) => accounts.find(a => a.id === id) ?? FALLBACK_ACCOUNT(id),
    [accounts],
  );

  return (
    <SettingsContext.Provider value={{
      macroCategories, investmentAutomation, categories: effectiveCategories, accounts, applePayCardMappings,
      visibleCategories, visibleAccounts, theme, themePreference,
      reminders: data.reminders as Record<string, boolean> | undefined,
      saveReminder: (field, value) => reportSave([{ action: 'reminder', field, value }]), includeInvestments, enableInvestments, enableBudget,
      insightDepth, aiEnabled, aiCoachWidgetEnabled, cashReserve, homeOrder, detailedInvestments, settingsLoaded: !!state.data,
      legacySettings: !!state.data && data.settingsCreatedAt === undefined,
      investmentValuesReady: legacyValues.ready && state.status === 'ready',
      settingsStatus: state.status, settingsRevision, settingsMessage: state.error ?? writeError,
      retrySettings: () => setAttempt(n => n + 1), dismissSettingsMessage: () => setWriteError(undefined), changeSettings,
      getCat, getAcc, restoreCategory, saveApplePayCardMapping, removeApplePayCardMapping, investmentValueRevision, saveCurrentValue,
      saveTheme: v => setPreference('theme', v),
      saveIncludeInvestments: v => setPreference('includeInvestments', v),
      saveEnableInvestments: v => setPreference('enableInvestments', v),
      saveEnableBudget: v => setPreference('enableBudget', v),
      saveInsightDepth: v => setPreference('insightDepth', v),
      saveAiEnabled: v => setPreference('aiEnabled', v),
      saveAiCoachWidgetEnabled: v => setPreference('aiCoachWidgetEnabled', v),
      saveCashReserve: v => setPreference('cashReserve', v),
      saveHomeOrder: v => setPreference('homeOrder', v),
    }}>
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings(): SettingsValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings must be used within SettingsProvider');
  return ctx;
}
