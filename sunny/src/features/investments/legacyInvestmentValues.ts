import { collection, doc, onSnapshot, runTransaction, type Firestore, type Transaction } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import type { CategoryDef } from '../../types';

interface InvestmentValue {
  currentValue: number;
  lastValueUpdate: string;
  revision: number;
}

const valuesCollection = (db: Firestore, uid: string) => collection(db, 'users', uid, 'legacyInvestmentValues');

export function applyInvestmentValues(categories: CategoryDef[], values: ReadonlyMap<string, InvestmentValue>): CategoryDef[] {
  return categories.map(category => {
    const value = values.get(category.id);
    return value && category.kind === 'investment'
      ? { ...category, currentValue: value.currentValue, lastValueUpdate: value.lastValueUpdate }
      : category;
  });
}

/** Read the same value documents in the transaction that stamps each movement. */
export async function readInvestmentValues(
  db: Firestore, uid: string, tx: Transaction, categories: CategoryDef[], ids: Iterable<string>,
) {
  const relevant = new Set(ids);
  const values = new Map<string, InvestmentValue>();
  const entries = await Promise.all(categories.filter(c => c.kind === 'investment' && relevant.has(c.id)).map(async c => {
    const ref = doc(valuesCollection(db, uid), c.id);
    const data = (await tx.get(ref)).data() as InvestmentValue | undefined;
    if (data) values.set(c.id, data);
    return { category: c, ref, data };
  }));
  return {
    categories: applyInvestmentValues(categories, values),
    write(next: CategoryDef[]) {
      const byId = new Map(next.map(c => [c.id, c]));
      for (const { category, ref, data } of entries) {
        const updated = byId.get(category.id);
        if (!updated || updated.currentValue === undefined || !updated.lastValueUpdate) continue;
        if (updated.currentValue === (data?.currentValue ?? category.currentValue)
          && updated.lastValueUpdate === (data?.lastValueUpdate ?? category.lastValueUpdate)) continue;
        tx.set(ref, {
          currentValue: updated.currentValue,
          lastValueUpdate: updated.lastValueUpdate,
          revision: (data?.revision ?? 0) + 1,
        });
      }
    },
  };
}

export interface ValueEditRevision {
  settingsRevision: number;
  valueRevision: number;
  linked: boolean;
}

export async function saveManualInvestmentValue(
  db: Firestore, uid: string, categoryId: string, value: number, date: string,
  expected: ValueEditRevision,
  stillActive: () => boolean,
): Promise<void> {
  const settings = doc(db, 'users', uid, 'meta', 'settings');
  const ref = doc(valuesCollection(db, uid), categoryId);
  await runTransaction(db, async tx => {
    if (!stillActive()) throw Error('La sessione è cambiata.');
    const [current, snap] = await Promise.all([tx.get(settings), tx.get(ref)]);
    const stored = current.data();
    const previous = snap.data() as InvestmentValue | undefined;
    if (!current.exists() || (stored?.settingsRevision ?? 0) !== expected.settingsRevision
      || (previous?.revision ?? 0) !== expected.valueRevision) {
      throw Error('Il controvalore è cambiato. Riapri la modifica e riprova.');
    }
    if (!Array.isArray(stored?.categories) || !stored.categories.some(c => c?.id === categoryId && c.kind === 'investment')) {
      throw Error('Posizione non disponibile.');
    }
    if (!stillActive()) throw Error('La sessione è cambiata.');
    tx.set(ref, { currentValue: value, lastValueUpdate: date, revision: expected.valueRevision + 1 });
  });
}

const empty = new Map<string, InvestmentValue>();
export function useLegacyInvestmentValues(db: Firestore, uid?: string) {
  const [state, setState] = useState<{ uid: string; values: Map<string, InvestmentValue>; ready: boolean }>();
  useEffect(() => {
    if (!uid) return;
    let active = true;
    const stop = onSnapshot(valuesCollection(db, uid), { includeMetadataChanges: true }, snap => {
      if (!active) return;
      const ready = !snap.metadata.fromCache && !snap.metadata.hasPendingWrites;
      if (!ready) {
        setState(previous => previous?.uid === uid && previous.ready ? { ...previous, ready: false } : previous);
        return;
      }
      setState({ uid, ready, values: new Map(snap.docs.map(d => [d.id, d.data() as InvestmentValue])) });
    }, () => {
      if (active) setState(previous => previous?.uid === uid ? { ...previous, ready: false } : previous);
    });
    return () => { active = false; stop(); };
  }, [db, uid]);
  return state?.uid === uid ? { values: state?.values ?? empty, ready: !!state?.ready } : { values: empty, ready: false };
}
