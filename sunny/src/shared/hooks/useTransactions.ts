import {isAdminUser} from '../featureFlags';
import {automationCall} from '../../features/investments/useInvestmentAutomation';
import { useState, useEffect, useCallback, useMemo } from 'react';
import { collection, query, orderBy, onSnapshot, doc, updateDoc, getDocs } from 'firebase/firestore';
import { User } from 'firebase/auth';
import { AccountDef, CategoryDef, Transaction, TransactionPatch, ownShare, investSign } from '../../types';
import { aggregateFlow } from '../financialFlow';
import { calculateAccountPositions } from '../accountPositions';
import { useTodayRomeISO } from './useTodayRomeISO';
import { resolveCreditCardTransactions, withCreditCardCashEffects, isCreditCardSettlement } from '../../../../functions/src/domain/creditCards';
import { deleteRefundReceipt, deleteSingleRefund } from '../../features/transactions/refundReceiptStore';
import { assertOrdinaryMutation, assertSeriesMutations } from '../refundMutationPolicy';
import { applyRefunds } from '../refunds';
import { isPending, isExpiredTemplate } from '../recurrence';
import { db } from '../../lib/firebase';
// Every write goes through the controvalore-sync layer: investment movements
// atomically update the category's currentValue (stamped + idempotent), all
// other movements fall through to plain batched writes.
import {
  createTransactionsSynced, replaceTransactionSynced, replaceSeriesSynced, replaceGroupSynced,
  deleteTransactionsSynced, patchTransactionsSynced, advanceInvestmentTemplate, type SeriesChange,
} from '../../features/investments/investmentValueSync';

export function useTransactions(user: User | null, accounts: AccountDef[] = [], includeInvestments = true, categories: CategoryDef[] = [], enableInvestments = true) {
  const todayISO = useTodayRomeISO();
  const [rawTransactions, setRawTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [synced, setSynced] = useState(false); // true once a SERVER snapshot (not cache) lands
  const [error, setError] = useState<string | null>(null);

  // Expired recurring templates (a series advanced past its `until`) are KEPT in
  // Firestore — never deleted — so an ended series stays resolvable/editable as a
  // series. But they must never appear as a row or feed totals/balances, so the
  // array the whole app consumes hides them. `allTransactions` keeps the full set
  // for series resolution (findTemplate).
  //
  // applyRefunds è l'UNICO punto in cui gli storni entrano nelle statistiche:
  // annota ogni spesa stornata con `refundedTotal` (campo derivato, mai scritto
  // su Firestore) così `ownShare` restituisce la spesa NETTA a tutti i consumer
  // — categorie, budget, insight, forecast, recap — senza che nessuno di loro
  // debba conoscere gli storni. La spesa originale resta intatta e la cassa usa
  // `grossOwnShare`, quindi saldi e flusso restano sulle date reali.
  const transactions = useMemo(
    () => applyRefunds(withCreditCardCashEffects(resolveCreditCardTransactions(rawTransactions.filter(t => !isExpiredTemplate(t)), accounts, todayISO), accounts), todayISO),
    [rawTransactions, accounts, todayISO],
  );

  useEffect(() => {
    if (!user) {
      setRawTransactions([]);
      setLoading(false);
      setSynced(false);
      return;
    }
    setError(null);
    setSynced(false);
    const col = collection(db, 'users', user.uid, 'transactions');
    const q = query(col, orderBy('date', 'desc'));
    return onSnapshot(q, { includeMetadataChanges: true },
      snap => {
        setRawTransactions(snap.docs.map(d => ({ id: d.id, ...(d.data() as Omit<Transaction, 'id'>) })));
        setError(null);
        setLoading(false);
        // Only mark "synced" on server-confirmed data — running the recurring
        // catch-up on a stale local cache could duplicate what the server holds.
        if (!snap.metadata.fromCache) setSynced(true);
      },
      err => {
        console.error('Firestore listen error:', err.code, err.message);
        if (err.code === 'permission-denied') {
          setError('Accesso negato da Firestore. Controlla le regole di sicurezza nel progetto Firebase.');
        } else {
          setError('Sincronizzazione non riuscita. I dati mostrati potrebbero non essere aggiornati.');
        }
        setLoading(false);
      },
    );
  // Depend on uid, not the user object — the object reference changes on every
  // token refresh, which would tear down and recreate the listener (and re-read
  // all documents). The listener only needs to restart when the actual user changes.
  }, [user?.uid]);

  // Stamp every newly created document with its creation time — used to break
  // same-date sort ties deterministically (most-recently-added first).
  const withCreatedAt = (tx: Omit<Transaction, 'id'>): Omit<Transaction, 'id'> =>
    ({ ...tx, createdAt: Date.now() });

  const addTransaction = useCallback(async (tx: Omit<Transaction, 'id'>) => {
    if (!user) return;
    await createTransactionsSynced(user.uid, [withCreatedAt(tx)]);
  }, [user]);

  /** Bulk create. `syncInvestments: false` (CSV import) keeps investments
   *  UNMANAGED like legacy data: importing history must never bump the
   *  controvalore the user already reconciled by hand. */
  const addTransactions = useCallback(async (
    txs: Omit<Transaction, 'id'>[],
    opts?: { syncInvestments?: boolean },
  ) => {
    if (!user) return;
    await createTransactionsSynced(user.uid, txs.map(withCreatedAt), opts);
  }, [user]);

  // An investment on either side (deleted or created) forces the atomic path;
  // otherwise the offline-safe batch handles it (no controvalore to touch).
  const idsTouchInvestment = (ids: string[]): boolean => {
    const set = new Set(ids);
    return rawTransactions.some(t => set.has(t.id) && t.type === 'investment');
  };

  const replaceGroup = useCallback(async (deleteIds: string[], create: Omit<Transaction, 'id'>[], creationKey?: string) => {
    if (!user) return;
    for (const id of deleteIds) { const before = rawTransactions.find(t=>t.id===id); if (before) { assertOrdinaryMutation(before,null,rawTransactions); if (rawTransactions.some(t=>t.refundOf===id)) throw new Error('Modifica o elimina prima gli storni collegati alla spesa.'); } }
    const mustSync = create.some(t => t.type === 'investment') || idsTouchInvestment(deleteIds);
    await replaceGroupSynced(user.uid, deleteIds, create.map(withCreatedAt), { mustSync, creationKey });
  }, [user, rawTransactions]);

  // Edit a SINGLE document in place: overwrite the SAME doc id (no delete), so
  // an already-inserted transaction is never removed by an edit — only its
  // contents change (and its id/createdAt survive). Investment edits revert the
  // previously applied controvalore delta and apply the new one atomically.
  const replaceInPlace = useCallback(async (id: string, data: Omit<Transaction, 'id'>, opts?: { seriesTemplate: Transaction }) => {
    if (!user) return;
    const before = rawTransactions.find(t=>t.id===id);
    if (before) assertOrdinaryMutation(before, data, rawTransactions);
    await replaceTransactionSynced(user.uid, id, data, opts);
  }, [user, rawTransactions]);

  const replaceSeries = useCallback(async (changes: SeriesChange[]) => {
    if (!user) return;
    assertSeriesMutations(changes,rawTransactions);
    await replaceSeriesSynced(user.uid, changes);
  }, [user, rawTransactions]);

  // Materialize overdue recurring occurrences: create the realized instances and
  // advance their templates to the next date. NON-DESTRUCTIVE — never deletes
  // (an ended series' template is just advanced past `until` → expired/hidden).
  //
  // INDEPENDENT writes (not one all-or-nothing batch): ONE malformed template
  // must not block materialization for EVERY series. Each occurrence is written
  // on its own (with its controvalore effect applied atomically), so a bad row
  // only loses itself. Creates run (and settle) FIRST: templates are only
  // advanced afterwards, so if a create fails the next catch-up retries it
  // (catchUpRecurring dedups already-materialized occurrences → no duplicates).
  const materializeRecurring = useCallback(async (
    creates: Omit<Transaction, 'id'>[],
    advance: { id: string; date: string; seriesId: string }[],
  ) => {
    if (!user || (creates.length === 0 && advance.length === 0)) return;
    if(isAdminUser(user)){
      const linked=await getDocs(collection(db,'users',user.uid,'investmentPositions'));
      if(!linked.empty){
        const positions=new Set(linked.docs.map(d=>d.id));
        const groups=new Set(rawTransactions.filter(t=>t.type==='investment'&&positions.has(t.category)).map(t=>t.groupId).filter(Boolean));
        const isLinked=(t:Partial<Transaction>)=>t.type==='investment'&&!!t.category&&positions.has(t.category)||t.type==='expense'&&!!t.groupId&&groups.has(t.groupId);
        const linkedTemplateIds=new Set(rawTransactions.filter(t=>t.recurring&&isLinked(t)).map(t=>t.id));
        if(creates.some(isLinked)||advance.some(a=>linkedTemplateIds.has(a.id)))await automationCall({action:'catchUpRecurring'});
        creates=creates.filter(t=>!isLinked(t));advance=advance.filter(a=>!linkedTemplateIds.has(a.id));
      }
    }
    const log = (tag: string) => (e: unknown) =>
      console.error(`materializeRecurring: ${tag} failed`, (e as { code?: string })?.code ?? e);

    // Keep a failed occurrence due for the next catch-up. Advancing its
    // template anyway would permanently skip it.
    const results = await Promise.allSettled(
      creates.map(tx => createTransactionsSynced(user.uid, [withCreatedAt(tx)])),
    );
    const failed = new Set(results.flatMap((result, index) => {
      if (result.status === 'fulfilled') return [];
      log('create')(result.reason);
      return [creates[index].seriesId];
    }));

    const templates = new Map(rawTransactions.filter(tx => tx.recurring).map(tx => [tx.id, tx]));
    await Promise.allSettled(advance.filter(a => !failed.has(a.seriesId)).map(a => {
      const template = templates.get(a.id);
      if (template?.type === 'investment') {
        return advanceInvestmentTemplate(user.uid, a.id, template.date, a.date, a.seriesId).catch(log('advance'));
      }
      return updateDoc(doc(db, 'users', user.uid, 'transactions', a.id), { date: a.date, seriesId: a.seriesId }).catch(log('advance'));
    }));
  }, [user,rawTransactions]);

  const updateTransactions = useCallback(async (ids: string[], patch: TransactionPatch) => {
    if (!user) return;
    // The atomic (never-degraded) path is mandatory when an investment can be
    // touched: either the patch retypes docs to investment, or one of the
    // selected docs already is one.
    const idSet = new Set(ids);
    for (const before of rawTransactions.filter(t=>idSet.has(t.id))) {
      if (before.type === 'refund') throw new Error('Modifica lo storno dal suo dettaglio.');
      assertOrdinaryMutation(before, {...before,...patch}, rawTransactions);
    }
    const mustSync = patch.type === 'investment'
      || rawTransactions.some(t => idSet.has(t.id) && t.type === 'investment');
    await patchTransactionsSynced(user.uid, ids, patch, { mustSync });
  }, [user, rawTransactions]);

  // Receipt operations contend on the same controls as source edits. A group
  // allocation (or its gain) always deletes the complete receipt, never one leg.
  const deleteSelected = async (requestedIds:string[], reset = false) => {
    if (!user) return;
    const requested = new Set(requestedIds);
    const rows = rawTransactions.filter(t=>requested.has(t.id));
    if (!reset) for (const row of rows) {
      if (isCreditCardSettlement(row)) throw new Error('Gli addebiti carta sono automatici: modifica i movimenti originali.');
      if (row.type === 'expense') assertOrdinaryMutation(row,null,rawTransactions);
    }
    const receiptIds = new Set(rows.map(t=>t.refundGroupId).filter((id):id is string=>!!id));
    if (reset) for (const row of rawTransactions) if (row.refundGroupId) receiptIds.add(row.refundGroupId);
    // First clear receipts. If a source is changed concurrently its writer
    // reads the updated controls before it can delete or reduce the expense.
    for (const receiptId of receiptIds) await deleteRefundReceipt(db,user.uid,receiptId);
    const linkedSingles = rawTransactions.filter(t=>t.type==='refund' && !t.refundGroupId
      && (requested.has(t.id) || (!!t.refundOf && requested.has(t.refundOf))));
    for (const row of linkedSingles) await deleteSingleRefund(db,user.uid,row.id);
    const ordinary = rows.filter(t=>!isCreditCardSettlement(t) && !t.refundGroupId && t.type!=='refund').map(t=>t.id);
    await deleteTransactionsSynced(user.uid, ordinary, {mustSync:idsTouchInvestment(ordinary)});
  };
  const deleteTransaction = useCallback(async (id:string) => { await deleteSelected([id]); },[user,rawTransactions]);
  const deleteTransactions = useCallback(async (ids:string[]) => { await deleteSelected(ids); },[user,rawTransactions]);
  const deleteAll = useCallback(async () => {
    await deleteSelected(rawTransactions.map(t=>t.id),true);
  },[user,rawTransactions]);

  // ── Derived ────────────────────────────────────────────────────────────────
  const derived = useMemo(() => {
    const cy = Number(todayISO.slice(0,4)), cm = Number(todayISO.slice(5,7)) - 1;
    const inCurrentMonth = (d: string) => d.slice(0,7) === todayISO.slice(0,7);

    // Planned (future, non-recurring) movements are forecasts, not realized cash
    // flow: keep them out of month totals, balances and trend until their date.
    const realized = transactions.filter(t => !isPending(t, todayISO));
    const monthTx = realized.filter(t => inCurrentMonth(t.date));

    const monthlyIncome = monthTx.filter(t => t.type === 'income').reduce((s, t) => s + t.amount, 0);
    const monthlyExpenses = monthTx.filter(t => t.type === 'expense').reduce((s, t) => s + ownShare(t), 0);
    // Net invested this month: deposits − withdrawals (direction-aware).
    const monthlyInvestments = enableInvestments
      ? monthTx.filter(t => t.type === 'investment').reduce((s, t) => s + investSign(t) * t.amount, 0)
      : 0;
    // Unified cash flow of the current month (single source of truth for the
    // dashboard cards): TFR excluded, source-less deposits counted as external
    // inflows, returned capital counted as inflow, transfers excluded.
    const monthlyFlow = aggregateFlow(monthTx);

    // NET deposited capital by category (all-time): initial balance + deposits
    // − withdrawals, floored at 0 per category. Zeroed when the feature is off.
    const investmentByCategory: Record<string, number> = {};
    let investmentTotal = 0;
    if (enableInvestments) {
      for (const c of categories) {
        if (c.kind === 'investment' && c.initialBalance) {
          investmentByCategory[c.id] = (investmentByCategory[c.id] ?? 0) + c.initialBalance;
        }
      }
      for (const t of realized) {
        if (t.type !== 'investment') continue;
        investmentByCategory[t.category] = (investmentByCategory[t.category] ?? 0) + investSign(t) * t.amount;
      }
      for (const id of Object.keys(investmentByCategory)) {
        investmentByCategory[id] = Math.max(0, investmentByCategory[id]);
        investmentTotal += investmentByCategory[id];
      }
    }

    const positions = calculateAccountPositions(realized, accounts);
    const accountBalances = positions.balances;
    const liquidity = positions.liquidity;
    // Card debt belongs in wealth even before it is paid out of the bank.
    const investmentValuationEnabled=categories.some(c=>!!c.valuationInfo);
    const investmentMarketTotal=enableInvestments?categories.filter(c=>c.kind==='investment').reduce((s,c)=>s+(c.currentValue??investmentByCategory[c.id]??0),0):0;
    const netWorth = positions.ledgerTotal + (includeInvestments ? (investmentValuationEnabled?investmentMarketTotal:investmentTotal) : 0);

    // Spending by category (current month, expenses)
    const categoryTotals: Record<string, number> = {};
    for (const t of monthTx) {
      if (t.type !== 'expense') continue;
      categoryTotals[t.category] = (categoryTotals[t.category] ?? 0) + ownShare(t);
    }

    // Spending by account (current month, expenses)
    const expenseByAccount: Record<string, number> = {};
    for (const t of monthTx) {
      if (t.type !== 'expense') continue;
      expenseByAccount[t.account] = (expenseByAccount[t.account] ?? 0) + ownShare(t);
    }

    // 12-month trend
    const trend: { key: string; income: number; expense: number; invest: number }[] = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(cy, cm - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      trend.push({ key, income: 0, expense: 0, invest: 0 });
    }
    for (const t of realized) {
      const key = t.date.slice(0, 7);
      const slot = trend.find(s => s.key === key);
      if (!slot) continue;
      if (t.type === 'income') slot.income += t.amount;
      else if (t.type === 'expense') slot.expense += ownShare(t);
      else if (t.type === 'investment' && enableInvestments) slot.invest += investSign(t) * t.amount;
    }

    const recent = [...realized]
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .slice(0, 20);

    return {
      monthlyIncome, monthlyExpenses, monthlyInvestments, monthlyFlow, investmentTotal, investmentMarketTotal, investmentValuationEnabled, investmentByCategory,
      accountBalances, creditCardBalances: positions.deferredBalances, liquidity, netWorth, categoryTotals, expenseByAccount, trend,
      recentTransactions: recent, monthTx,
    };
  }, [transactions, accounts, includeInvestments, categories, enableInvestments, todayISO]);

  return {
    transactions, allTransactions: rawTransactions, loading, synced, error,
    addTransaction, addTransactions, replaceGroup, replaceInPlace, replaceSeries, materializeRecurring,
    updateTransactions,
    deleteTransaction, deleteTransactions, deleteAll,
    ...derived,
  };
}
