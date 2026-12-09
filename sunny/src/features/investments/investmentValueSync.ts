import { readInvestmentValues } from './legacyInvestmentValues';
import {isAdminUser} from '../../shared/featureFlags';
import {automationCall} from './useInvestmentAutomation';
/**
 * Controvalore sync — Firestore I/O. Ogni operazione di scrittura sulle
 * transazioni passa da qui quando può toccare il controvalore: documento/i e
 * controvalore della posizione vengono aggiornati nella stessa transazione (letture prima, scritture dopo), quindi:
 *
 *  - atomicità: stamp `valueEffect` e nuovo currentValue committano insieme;
 *  - idempotenza: lo stamp è riletto dentro la transazione — un retry o una
 *    doppia chiamata rivede lo stato reale e produce effetto netto nullo;
 *  - revert esatto su modifica/eliminazione (si annulla il delta APPLICATO).
 *
 * NESSUN FALLBACK per gli investimenti: se la transazione atomica fallisce
 * (offline compreso) l'errore viene PROPAGATO — non si salva nulla, la form
 * resta aperta e mostra Retry. Il degradare silenzioso a plain-write creava
 * stati incoerenti (movimento salvato, controvalore no). Le operazioni che
 * creano movimenti ordinari mantengono la scrittura semplice offline-safe;
 * modifiche/eliminazioni richiedono la transazione per proteggere i rimborsi.
 *
 * DATE FUTURE: un investimento "previsto" (data > oggi) NON aggiorna il
 * controvalore alla scrittura — viene marcato `valuePending: true` e
 * riconciliato UNA SOLA VOLTA quando diventa effettivo, dal reconciler
 * idempotente in fondo al file (richiamato all'avvio, come il catch-up delle
 * ricorrenti).
 */
import {
  collection, doc, writeBatch, runTransaction, getDocs, getDoc,
  DocumentReference, Transaction as FsTransaction, deleteField, serverTimestamp,
} from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { CategoryDef, Transaction, TransactionPatch, AppliedValueEffect } from '../../types';
import {
  planValueChange, applyValueChanges, ValueRequest, ValuePlan, desiredValueDelta,
} from './investmentValueCore';
import { isSeriesOverride } from '../../shared/recurrence';
import { assertRefundSourceMutation } from '../transactions/refundReceiptStore';

type TxData = Omit<Transaction, 'id'>;

// Recursively drop `undefined` values — Firestore rejects writes that contain
// `undefined` anywhere, including nested objects (e.g. recurring.until).
function stripUndefined<T>(obj: T): T {
  if (Array.isArray(obj)) return obj.map(v => stripUndefined(v)) as T;
  if (obj && typeof obj === 'object') {
    return Object.fromEntries(
      Object.entries(obj as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, stripUndefined(v)]),
    ) as T;
  }
  return obj;
}

const txCol = (uid: string) => collection(db, 'users', uid, 'transactions');
const txDoc = (uid: string, id: string) => doc(db, 'users', uid, 'transactions', id);
const settingsDoc = (uid: string) => doc(db, 'users', uid, 'meta', 'settings');

/** "Oggi" in Europe/Rome (YYYY-MM-DD) — the app's product timezone: both the
 *  pending cutoff and lastValueUpdate use it. */
export const romeTodayISO = (): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());

/** Might a creation require the controvalore machinery? Pure-expense creates
 *  keep the historical plain-write path. */
const involvesInvestment = (datas: (TxData | TransactionPatch | null)[]): boolean =>
  datas.some(d => d != null && ('type' in d ? d.type === 'investment' : false));

/** Refund rows must go through their repository to keep allocation controls in
 * sync. Generated settlements are writable only by the backend. */
function assertOrdinaryMutation(id: string, data: TxData | null): void {
  if (id.startsWith('__cc__') || (data && 'creditCardSettlement' in data)) {
    throw new Error('La distinta carta è automatica: modifica i movimenti sorgente.');
  }
  if (data && (data.type === 'refund' || 'refundOf' in data || 'refundGroupId' in data)) {
    throw new Error('Modifica o elimina il rimborso dal modulo dedicato.');
  }
}

/**
 * Execute the shared read→plan→write sequence inside a Firestore transaction.
 * `ops` describe the doc writes; plans are computed from the FRESH doc states.
 */
interface SyncOp {
  ref: DocumentReference;
  /** null = delete; otherwise the full new doc payload (create/overwrite). */
  data: TxData | null;
  /** true when ref points at a doc being created (skip the read). */
  isCreate: boolean;
  idempotentCreate?: boolean;
  seriesTemplate?: Transaction;
  expectedTemplate?: Transaction;
  unlinkSeries?: string;
}

/** Drop inherited investment stamps and client-only derived figures. */
function ordinaryPayload(data: TxData): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...stripUndefined(data) };
  // Never trust inherited bookkeeping on the payload — it's recomputed here.
  delete payload.valueEffect;
  delete payload.valuePending;
  // Campo DERIVATO dagli storni (applyRefunds), come `projected`: si ricalcola a
  // ogni caricamento e non va mai persistito, o resterebbe congelato nel doc.
  delete payload.refundedTotal;
  delete payload.cashDelta;
  return payload;
}

/** Build the final payload for one op from its plan + apply results. */
function buildPayload(
  data: TxData,
  plan: ValuePlan,
  appliedChange: { category: string; applied: number } | null,
  now: number,
): Record<string, unknown> {
  const payload = ordinaryPayload(data);
  if (plan.stamp === 'set' && appliedChange) {
    payload.valueEffect = {
      category: appliedChange.category,
      delta: appliedChange.applied,
      appliedAt: now,
    } satisfies AppliedValueEffect;
  }
  if (plan.pending) payload.valuePending = true;
  return payload;
}

function markInvestmentValueCommit(uid: string, tx: FsTransaction) {
  tx.set(doc(db, 'users', uid, 'meta', 'investmentValueCommit'), { at: serverTimestamp() });
}

export async function advanceInvestmentTemplate(
  uid: string, id: string, expectedDate: string, nextDate: string, seriesId: string,
): Promise<void> {
  const ref = txDoc(uid, id);
  await runTransaction(db, async tx => {
    const current = (await tx.get(ref)).data();
    if (current?.type !== 'investment' || !current.recurring
      || current.date !== expectedDate || (current.seriesId ?? id) !== seriesId) return;
    markInvestmentValueCommit(uid, tx);
    tx.update(ref, { date: nextDate, seriesId });
  });
}

async function runSyncTransaction(uid: string, ops: SyncOp[]): Promise<void> {
  const todayISO = romeTodayISO();
  await runTransaction(db, async (trx: FsTransaction) => {
    const first = ops.find(op => op.idempotentCreate);
    if (first && (await trx.get(first.ref)).exists()) return;
    // ── Reads first ──────────────────────────────────────────────────────────
    const settingsRef = settingsDoc(uid);
    const settingsSnap = await trx.get(settingsRef);
    const categories: CategoryDef[] =
      (settingsSnap.data()?.categories as CategoryDef[] | undefined) ?? [];

    const plans: { op: SyncOp; plan: ValuePlan }[] = [];
    let needsInvestmentCommit = false;
    for (const op of ops) {
      let exists = false;
      let priorType: string | undefined;
      let priorEffect: AppliedValueEffect | null = null;
      let priorPending = false;
      if (!op.isCreate) {
        const snap = await trx.get(op.ref);
        exists = snap.exists();
        const d = snap.data() ?? {};
        if (op.expectedTemplate) {
          const expected = op.expectedTemplate;
          const normalize = (value: unknown): unknown => Array.isArray(value) ? value.map(normalize) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,normalize(item)])) : value;
          if (isSeriesOverride(d as Partial<Transaction>, expected) || d.seriesId !== expected.seriesId || d.date !== expected.date || JSON.stringify(normalize(d.recurring)) !== JSON.stringify(normalize(expected.recurring)) || JSON.stringify(normalize(d.seriesMeta)) !== JSON.stringify(normalize(expected.seriesMeta))) {
            throw new Error('La serie è cambiata su un altro dispositivo. Chiudi e riapri la modifica prima di salvare.');
          }
        }
        if (op.unlinkSeries) {
          if (d.seriesId !== op.unlinkSeries) continue;
          const {seriesId: _sid, recurring: _rule, seriesMeta: _meta, ...fresh} = d;
          op.data = fresh as TxData;
          needsInvestmentCommit ||= d.valueEffect != null;
          plans.push({op,plan:{revert:null,request:null,stamp:'none',pending:false}});
          continue;
        }
        // Re-read the override in the transaction so a concurrent manual edit wins.
        if (op.seriesTemplate && (d.seriesId !== (op.seriesTemplate.seriesId ?? op.seriesTemplate.id) || isSeriesOverride(d as Partial<Transaction>, op.seriesTemplate))) continue;
        if (exists) {
          assertOrdinaryMutation(op.ref.id, d as TxData);
          await assertRefundSourceMutation(db, uid, { ...d, id: op.ref.id } as Transaction, op.data, trx);
        }
        needsInvestmentCommit ||= d.valueEffect != null
          || (d.type === 'investment' && !!d.recurring && !!op.data && op.data.date !== d.date);
        priorType = d.type as string | undefined;
        priorEffect = (d.valueEffect as AppliedValueEffect | undefined) ?? null;
        priorPending = d.valuePending === true;
      }
      plans.push({
        op,
        plan: planValueChange({ exists, priorType, priorEffect, priorPending, next: op.data, todayISO }),
      });
    }

    // Net the reversals by position before clamping. Removing a deposit and a
    // withdrawal together must undo both effects regardless of document order.
    const reverts = new Map<string, number>();
    for (const { plan } of plans) {
      if (plan.revert) {
        const { category, delta } = plan.revert;
        reverts.set(category, (reverts.get(category) ?? 0) + delta);
      }
    }
    const changes: ValueRequest[] = [...reverts].map(([category, delta]) => ({ category, delta }));
    const requestIndex: (number | null)[] = []; // per-plan index into its new request
    for (const { plan } of plans) {
      if (plan.request) { requestIndex.push(changes.length); changes.push(plan.request); }
      else requestIndex.push(null);
    }
    const values = await readInvestmentValues(db, uid, trx, categories, changes.map(change => change.category));
    const result = applyValueChanges(values.categories, changes, todayISO);

    // ── Writes ───────────────────────────────────────────────────────────────
    if (needsInvestmentCommit || changes.length) markInvestmentValueCommit(uid, trx);
    const now = Date.now();
    plans.forEach(({ op, plan }, i) => {
      if (op.data === null) { trx.delete(op.ref); return; }
      if (op.unlinkSeries) { trx.set(op.ref, op.data); return; }
      const reqIdx = requestIndex[i];
      const appliedChange = plan.stamp === 'set' && reqIdx !== null ? result.applied[reqIdx] : null;
      trx.set(op.ref, buildPayload(op.data, plan, appliedChange, now));
    });

    if (result.changed && settingsSnap.exists()) {
      values.write(result.categories);
    }
  });
}

/** Plain (offline-safe) batch write: NON-investment ops only — docs are
 *  written as-is, the controvalore is never involved. */
async function plainWrite(uid: string, ops: SyncOp[]): Promise<void> {
  const batch = writeBatch(db);
  for (const op of ops) {
    if (op.data === null) batch.delete(op.ref);
    else batch.set(op.ref, ordinaryPayload(op.data));
  }
  await batch.commit();
}

/** Existing sources must contend on their fresh document and refund control.
 *  Unlike new ordinary creations, these mutations require connectivity. */
async function guardedPlainWrite(uid: string, ops: SyncOp[]): Promise<void> {
  await runTransaction(db, async trx => {
    const first = ops.find(op => op.idempotentCreate);
    if (first && (await trx.get(first.ref)).exists()) return;
    for (const op of ops) {
      if (op.isCreate) continue;
      const snap = await trx.get(op.ref);
      if (snap.exists()) {
        assertOrdinaryMutation(op.ref.id, snap.data() as TxData);
        await assertRefundSourceMutation(db, uid, { ...snap.data(), id: op.ref.id } as Transaction, op.data, trx);
      }
    }
    // Every source and control has been read before the first write.
    for (const op of ops) {
      if (op.data === null) trx.delete(op.ref);
      else trx.set(op.ref, ordinaryPayload(op.data));
    }
  });
}

async function runOps(uid: string, ops: SyncOp[], needsSync: boolean): Promise<void> {
  if (ops.length === 0) return;
  for (const op of ops) assertOrdinaryMutation(op.ref.id, op.data);
  if(isAdminUser({uid})&&(needsSync||!ops.every(o=>o.isCreate))){
    const linked=await getDocs(collection(db,'users',uid,'investmentPositions'));
    if(!linked.empty){
      const ids=new Set(linked.docs.map(d=>d.id));
      const previous=await Promise.all(ops.filter(o=>!o.isCreate).map(o=>getDoc(o.ref)));
      if(ops.some(o=>o.data&&ids.has(o.data.category))||previous.some(s=>ids.has(s.data()?.category)||s.data()?.investmentPositionId)){
        await automationCall({action:'legacyOps',ops:ops.map(o=>({id:o.ref.id,data:o.data,seriesTemplate:o.seriesTemplate,expectedTemplate:o.expectedTemplate,unlinkSeries:o.unlinkSeries}))});return;
      }
    }
  }
  if (!needsSync) {
    if (ops.every(op => op.isCreate && !op.idempotentCreate)) await plainWrite(uid, ops);
    else await guardedPlainWrite(uid, ops);
    return;
  }
  // Investments: atomic or NOTHING. Any failure (offline included) propagates
  // to the caller so the form can stay open and offer Retry — a movement must
  // never land without its controvalore effect.
  await runSyncTransaction(uid, ops);
}

// ── Public operations (used by useTransactions) ───────────────────────────────

const CHUNK = 180; // stays well inside the 500-writes-per-transaction limit

/** Create N documents (auto-id), applying + stamping investment effects. */
export async function createTransactionsSynced(
  uid: string,
  txs: TxData[],
  opts?: { syncInvestments?: boolean },
): Promise<void> {
  const sync = opts?.syncInvestments ?? true;
  for (let i = 0; i < txs.length; i += CHUNK) {
    const slice = txs.slice(i, i + CHUNK);
    const ops: SyncOp[] = slice.map(data => ({ ref: doc(txCol(uid)), data, isCreate: true }));
    await runOps(uid, ops, sync && involvesInvestment(slice));
  }
}

/** Overwrite ONE document in place (same id), reverting/reapplying its effect. */
export async function replaceTransactionSynced(uid: string, id: string, data: TxData, opts?: { seriesTemplate: Transaction }): Promise<void> {
  const ref = txDoc(uid, id);
  // The prior state may be an investment even when the new one isn't: the
  // pre-filter must stay conservative, so sync whenever either side could be.
  await runOps(uid, [{ ref, data, isCreate: false, seriesTemplate: opts?.seriesTemplate }], true);
}

/** Commit a series template and its ordinary occurrences together. Every
 * protected occurrence is rechecked in the transaction before any writes. */
export interface SeriesChange {id:string;data:TxData | null;seriesTemplate?:Transaction;expectedTemplate?:Transaction;unlinkSeries?:string}
export async function replaceSeriesSynced(uid: string, changes: SeriesChange[]): Promise<void> {
  const ops = changes.map(change => ({ref: txDoc(uid, change.id), data: change.data, isCreate: false, seriesTemplate: change.seriesTemplate,expectedTemplate:change.expectedTemplate,unlinkSeries:change.unlinkSeries}));
  await runOps(uid, ops, true);
}

/**
 * Delete documents. `mustSync` (from the caller's local data) TRUE when any
 * deleted doc is an investment → atomic revert of its controvalore effect,
 * failures propagate. FALSE skips investment accounting, but still reads and
 * guards existing sources transactionally against concurrent refunds.
 */
export async function deleteTransactionsSynced(
  uid: string,
  ids: string[],
  opts?: { mustSync?: boolean },
): Promise<void> {
  const mustSync = opts?.mustSync ?? true;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const ops: SyncOp[] = ids.slice(i, i + CHUNK)
      .map(id => ({ ref: txDoc(uid, id), data: null, isCreate: false }));
    await runOps(uid, ops, mustSync);
  }
}

/**
 * Group restructure: delete + create together. `mustSync` (from the caller's
 * local data) TRUE when any deleted OR created doc is an investment → atomic;
 * FALSE skips investment accounting, retaining transactional source guards.
 */
export async function replaceGroupSynced(
  uid: string,
  deleteIds: string[],
  create: TxData[],
  opts?: { mustSync?: boolean; creationKey?: string },
): Promise<void> {
  const mustSync = opts?.mustSync ?? true;
  const ops: SyncOp[] = [
    ...deleteIds.map(id => ({ ref: txDoc(uid, id), data: null as TxData | null, isCreate: false })),
    ...create.map((data, index) => ({
      ref: opts?.creationKey ? txDoc(uid, `${opts.creationKey}-${index}`) : doc(txCol(uid)),
      data, isCreate: true, idempotentCreate: !!opts?.creationKey,
    })),
  ];
  await runOps(uid, ops, mustSync);
}

/**
 * Bulk field patch (category/account/type): read each doc, merge, resync.
 * `mustSync` (computed by the caller from its local data): TRUE when the patch
 * can touch an investment → atomic path only, failures propagate. FALSE →
 * source-guarded transaction without investment accounting.
 */
export async function patchTransactionsSynced(
  uid: string,
  ids: string[],
  patch: TransactionPatch,
  opts?: { mustSync?: boolean },
): Promise<void> {
  const clean = stripUndefined(patch);
  const mustSync = opts?.mustSync ?? true;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const slice = ids.slice(i, i + CHUNK);
    if(isAdminUser({uid})){
      const linked=await getDocs(collection(db,'users',uid,'investmentPositions'));
      if(!linked.empty){const positions=new Set(linked.docs.map(d=>d.id));const selected=await Promise.all(slice.map(id=>getDoc(txDoc(uid,id))));
        if(selected.some(d=>d.data()?.investmentPositionId||positions.has(d.data()?.category))){await automationCall({action:'bulkPatch',ids:slice,patch:clean});continue;}
      }
    }
    if (!mustSync) {
      await runTransaction(db, async trx => {
        const rows: { ref: DocumentReference; data: TxData }[] = [];
        for (const id of slice) {
          const ref = txDoc(uid, id);
          const snap = await trx.get(ref);
          if (!snap.exists()) continue;
          const prior = { ...snap.data(), id } as Transaction;
          const data = { ...snap.data(), ...clean } as TxData;
          assertOrdinaryMutation(id, prior);
          assertOrdinaryMutation(id, data);
          await assertRefundSourceMutation(db, uid, prior, data, trx);
          rows.push({ ref, data });
        }
        for (const row of rows) {
          const payload: Record<string, unknown> = { ...stripUndefined(row.data) };
          delete payload.refundedTotal;
          delete payload.cashDelta;
          trx.set(row.ref, payload);
        }
      });
      continue;
    }
    const todayISO = romeTodayISO();
    await runTransaction(db, async (trx) => {
      const settingsRef = settingsDoc(uid);
      const settingsSnap = await trx.get(settingsRef);
      const categories: CategoryDef[] =
        (settingsSnap.data()?.categories as CategoryDef[] | undefined) ?? [];

      const rows: { ref: DocumentReference; data: TxData; plan: ValuePlan }[] = [];
      for (const id of slice) {
        const ref = txDoc(uid, id);
        const snap = await trx.get(ref);
        if (!snap.exists()) continue;
        const prior = snap.data() as TxData & { valueEffect?: AppliedValueEffect; valuePending?: boolean };
        const next = { ...prior, ...clean } as TxData;
        assertOrdinaryMutation(id, prior);
        assertOrdinaryMutation(id, next);
        await assertRefundSourceMutation(db, uid, { ...prior, id }, next, trx);
        rows.push({
          ref,
          data: next,
          plan: planValueChange({
            exists: true,
            priorType: prior.type,
            priorEffect: prior.valueEffect ?? null,
            priorPending: prior.valuePending === true,
            next,
            todayISO,
          }),
        });
      }

      const changes: ValueRequest[] = [];
      const requestIndex: (number | null)[] = [];
      for (const r of rows) if (r.plan.revert) changes.push(r.plan.revert);
      for (const r of rows) {
        if (r.plan.request) { requestIndex.push(changes.length); changes.push(r.plan.request); }
        else requestIndex.push(null);
      }
      const values = await readInvestmentValues(db, uid, trx, categories, changes.map(change => change.category));
      const result = applyValueChanges(values.categories, changes, todayISO);

      if (changes.length) markInvestmentValueCommit(uid, trx);
      const now = Date.now();
      rows.forEach((r, i) => {
        const reqIdx = requestIndex[i];
        const appliedChange = r.plan.stamp === 'set' && reqIdx !== null ? result.applied[reqIdx] : null;
        trx.set(r.ref, buildPayload(r.data, r.plan, appliedChange, now));
      });
      if (result.changed && settingsSnap.exists()) {
        values.write(result.categories);
      }
    });
  }
}

// ── Pending reconciler ────────────────────────────────────────────────────────

const RECONCILE_CHUNK = 40;

/**
 * Apply the controvalore effect of investments that were future-dated at write
 * time and are now DUE (valuePending && date <= today, Europe/Rome).
 *
 * Called on app load with the ids the client sees as pending (like the
 * recurring catch-up). Idempotent & race-safe: each doc is re-read INSIDE the
 * transaction — if another device already reconciled it (stamp present /
 * marker gone) or the user re-dated it to the future, it is skipped. The stamp
 * and the settings update commit atomically, so the effect can never be
 * applied twice nor half-applied.
 */
export async function reconcilePendingInvestments(uid: string, candidateIds: string[]): Promise<void> {
  if (candidateIds.length === 0) return;
  const todayISO = romeTodayISO();
  if(isAdminUser({uid})){
    const linked=await getDocs(collection(db,'users',uid,'investmentPositions'));
    if(!linked.empty){
      const ids=new Set(linked.docs.map(d=>d.id));const documents=await Promise.all(candidateIds.map(id=>getDoc(txDoc(uid,id))));
      const due=documents.filter(s=>s.exists()&&ids.has(s.data()?.category)&&s.data()?.valuePending&&s.data()?.date<=todayISO);
      if(due.length)await automationCall({action:'reconcilePending',ids:due.map(s=>s.id)});
      const handled=new Set(documents.filter(s=>ids.has(s.data()?.category)).map(s=>s.id));candidateIds=candidateIds.filter(id=>!handled.has(id));
    }
  }
  for (let i = 0; i < candidateIds.length; i += RECONCILE_CHUNK) {
    const slice = candidateIds.slice(i, i + RECONCILE_CHUNK);
    await runTransaction(db, async (trx) => {
      const settingsRef = settingsDoc(uid);
      const settingsSnap = await trx.get(settingsRef);
      const categories: CategoryDef[] =
        (settingsSnap.data()?.categories as CategoryDef[] | undefined) ?? [];

      const due: { ref: DocumentReference; request: ValueRequest }[] = [];
      for (const id of slice) {
        const ref = txDoc(uid, id);
        const snap = await trx.get(ref);
        if (!snap.exists()) continue;
        const d = snap.data() as TxData & { valueEffect?: AppliedValueEffect; valuePending?: boolean };
        if (d.valuePending !== true || d.valueEffect) continue;  // already handled elsewhere
        const request = desiredValueDelta(d, todayISO);          // null while still future
        if (!request) continue;
        due.push({ ref, request });
      }
      if (due.length === 0) return;

      const values = await readInvestmentValues(db, uid, trx, categories, due.map(d => d.request.category));
      const result = applyValueChanges(values.categories, due.map(d => d.request), todayISO);
      markInvestmentValueCommit(uid, trx);
      const now = Date.now();
      due.forEach((d, idx) => {
        trx.update(d.ref, {
          valueEffect: {
            category: result.applied[idx].category,
            delta: result.applied[idx].applied,
            appliedAt: now,
          } satisfies AppliedValueEffect,
          valuePending: deleteField(),
        });
      });
      if (result.changed && settingsSnap.exists()) {
        values.write(result.categories);
      }
    });
  }
}
