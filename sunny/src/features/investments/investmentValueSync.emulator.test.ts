/**
 * Integration test of the REAL controvalore-sync layer against the Firestore
 * emulator, with the project's REAL security rules loaded. Reproduces the
 * delete of a source-less investment deposit end-to-end.
 *
 * Run under the emulator (see firestore-tests):
 *   firebase emulators:exec --only firestore --project sunny-test \
 *     "npx vitest run investmentValueSync.emulator"
 *
 * Skipped automatically when the emulator isn't reachable (FIRESTORE_EMULATOR_HOST
 * unset), so the normal unit run stays green.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  getFirestore, connectFirestoreEmulator, doc, getDoc, collection, getDocs, runTransaction, setDoc, updateDoc, deleteDoc,
} from 'firebase/firestore';
import { accountDelta } from '../../shared/financialFlow';
import type { Transaction } from '../../types';
import { buildInvestmentDeposit, buildInvestmentWithdrawal } from './investmentTransactionBuilder';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, type RulesTestEnvironment } from '../../../../firestore-tests/node_modules/@firebase/rules-unit-testing';
import { doc as seedDoc, setDoc as seedSetDoc, deleteDoc as seedDeleteDoc } from '../../../../firestore-tests/node_modules/firebase/firestore';

const EMU = process.env.FIRESTORE_EMULATOR_HOST;
const run = EMU ? describe : describe.skip;

// Point the sync module's `db` at the emulator BEFORE it is imported.
const projectId = 'demo-sunny-legacy-values';
const UID = 'user-emulator-1';
const app = initializeApp({ projectId, apiKey: 'fake' }, `emu-${Date.now()}`);
const db = getFirestore(app);
if (EMU) {
  const [host, port] = EMU.split(':');
  connectFirestoreEmulator(db, host, Number(port), { mockUserToken: { sub: UID } });
}
vi.mock('../../lib/firebase', () => ({ db }));

let env: RulesTestEnvironment;
const seed = (settings: Record<string, unknown>, resetValue = false) => env.withSecurityRulesDisabled(async context => {
  await seedSetDoc(seedDoc(context.firestore(), 'users', UID, 'meta', 'settings'), settings);
  if (resetValue) await seedDeleteDoc(seedDoc(context.firestore(), 'users', UID, 'legacyInvestmentValues', 'fondo'));
});
const readValue = async () => (await getDoc(doc(db, 'users', UID, 'legacyInvestmentValues', 'fondo'))).data()?.currentValue;

run('investmentValueSync — delete a source-less investment (emulator + rules)', () => {
  let sync: typeof import('./investmentValueSync');

  beforeAll(async () => {
    env = await initializeTestEnvironment({ projectId, firestore: { rules: readFileSync(new URL('../../../../firestore.rules', import.meta.url), 'utf8') } });
    await env.clearFirestore();
    sync = await import('./investmentValueSync');
    // Seed settings with one pension investment category (no currentValue yet).
    await seed({
      categories: [
        { id: 'fondo', label: 'Fondo pensione', icon: '🛡️', color: '#8FB0A0', kind: 'investment', fundType: 'pension' },
        { id: 'casa', label: 'Casa', icon: '🏠', color: '#ccc', kind: 'expense' },
      ],
      accounts: [{ id: 'cc', label: 'Conto', icon: '🏦', color: '#888' }],
      theme: 'dark',
    });
  });

  it('deduplicates a retried movement group with the same creation key', async () => {
    const key = crypto.randomUUID();
    const first = {
      type: 'expense' as const, description: 'Spesa prova',
      amount: 25, date: '2026-07-01', category: 'casa', account: 'cc',
    };
    await sync.replaceGroupSynced(UID, [], [first], { mustSync: false, creationKey: key });
    await sync.replaceGroupSynced(UID, [], [first, { ...first, description: 'Tentativo ripetuto' }],
      { mustSync: false, creationKey: key });
    const result = await getDocs(collection(db, 'users', UID, 'transactions'));
    expect(result.docs.map(row => row.id)).toEqual([`${key}-0`]);
    await sync.deleteTransactionsSynced(UID, [`${key}-0`], { mustSync: false });
  });

  it('moves cash and position value together for a deposit and a withdrawal at cost', async () => {
    const date = '2026-07-01';
    const category = 'fondo';
    const account = 'cc';
    const transactions = collection(db, 'users', UID, 'transactions');
    await sync.createTransactionsSynced(UID, buildInvestmentDeposit({ category, amount: 75, date, account }));
    expect(await readValue()).toBe(75);
    const withdrawal = buildInvestmentWithdrawal({
      category, categoryLabel: 'Fondo pensione', amount: 25, deposited: 75, currentValue: 75, toAccount: account, date,
    });
    await sync.createTransactionsSynced(UID, withdrawal.transactions);
    const rows = (await getDocs(transactions)).docs.map(row => ({ ...row.data(), id: row.id }) as Transaction);
    expect(await readValue()).toBe(50);
    expect(rows.reduce((cash, row) => cash + accountDelta(row, account), 0)).toBe(-50);
    expect(rows.map(row => row.type)).toEqual(['investment', 'investment']);
    const deposit = rows.find(row => row.direction === 'in')!;
    const withdrawalRow = rows.find(row => row.direction === 'out')!;
    await sync.deleteTransactionsSynced(UID, [deposit.id, withdrawalRow.id]);
    expect(await readValue()).toBe(0);
  });

  it('blocks an old tab from deleting a deposit without adjusting the live value', async () => {
    await sync.createTransactionsSynced(UID, [{
      type: 'investment', direction: 'in', description: 'Versamento della nuova scheda',
      amount: 150, date: '2026-07-01', category: 'fondo', account: '',
    }]);
    const settings = doc(db, 'users', UID, 'meta', 'settings');
    const movements = collection(db, 'users', UID, 'transactions');
    const [deposit] = (await getDocs(movements)).docs;
    expect(await readValue()).toBe(150);
    expect((await getDoc(settings)).data()?.categories[0].currentValue).toBeUndefined();

    const oldDelete = runTransaction(db, async tx => {
      await tx.get(settings);
      const movement = await tx.get(deposit.ref);
      expect(movement.data()?.valueEffect.delta).toBe(150);
      // The old client clamps 0 − 150 to 0 and omits the settings write.
      tx.delete(deposit.ref);
    });
    try {
      await expect(oldDelete).rejects.toMatchObject({ code: 'permission-denied' });
      expect((await getDoc(deposit.ref)).exists()).toBe(true);
      expect(await readValue()).toBe(150);
    } finally {
      // Restore fixture isolation even when testing the pre-fix rules.
      await env.withSecurityRulesDisabled(async context => {
        await seedSetDoc(seedDoc(context.firestore(), 'users', UID, 'transactions', deposit.id), deposit.data());
      });
      await sync.deleteTransactionsSynced(UID, [deposit.id]);
    }
    expect(await readValue()).toBe(0);
  });

  it('does not let an old tab advance an investment after its occurrence was rejected', async () => {
    const ref = doc(db, 'users', UID, 'transactions', 'template-old-client');
    const occurrence = doc(db, 'users', UID, 'transactions', 'occurrence-old-client');
    const data = { type: 'investment', direction: 'out', description: 'Ricorrente',
      amount: 100, date: '2026-07-01', category: 'fondo', account: '',
    };
    await setDoc(ref, { ...data, recurring: { freq: 'monthly' } });
    try {
      // The old app can stamp zero and omit the settings write when its value is zero.
      await expect(setDoc(occurrence, { ...data, seriesId: ref.id,
        valueEffect: { category: 'fondo', delta: 0, appliedAt: Date.now() },
      })).rejects.toMatchObject({ code: 'permission-denied' });
      await expect(updateDoc(ref, { date: '2026-08-01', seriesId: ref.id }))
        .rejects.toMatchObject({ code: 'permission-denied' });
      expect((await getDoc(ref)).data()?.date).toBe('2026-07-01');
      expect((await getDoc(occurrence)).exists()).toBe(false);

      await sync.createTransactionsSynced(UID, [{ ...data, type: 'investment', direction: 'out', seriesId: ref.id }]);
      await sync.advanceInvestmentTemplate(UID, ref.id, '2026-07-01', '2026-08-01', ref.id);
      expect((await getDoc(ref)).data()?.date).toBe('2026-08-01');
      // A retry with an old template cannot move it again.
      await sync.advanceInvestmentTemplate(UID, ref.id, '2026-07-01', '2026-09-01', ref.id);
      expect((await getDoc(ref)).data()?.date).toBe('2026-08-01');
    } finally {
      const realized = (await getDocs(collection(db, 'users', UID, 'transactions'))).docs
        .filter(row => row.id !== ref.id && row.data().seriesId === ref.id);
      await sync.deleteTransactionsSynced(UID, realized.map(row => row.id));
      await deleteDoc(ref);
    }
  });

  it('applies deferred values and supports a 24-row managed bulk edit and delete', async () => {
    const pending = doc(db, 'users', UID, 'transactions', 'deferred-investment');
    const movements = collection(db, 'users', UID, 'transactions');
    const data = { type: 'investment', direction: 'in', description: 'Investimento differito',
      amount: 10, date: '2026-07-01', category: 'fondo', account: '',
    } as const;
    await setDoc(pending, { ...data, valuePending: true });
    await sync.reconcilePendingInvestments(UID, [pending.id]);
    expect((await getDoc(pending)).data()?.valueEffect.delta).toBe(10);
    expect(await readValue()).toBe(10);
    await sync.createTransactionsSynced(UID, Array.from({ length: 23 }, () => data));
    const ids = (await getDocs(movements)).docs.map(row => row.id);
    expect(ids).toHaveLength(24);
    expect(await readValue()).toBe(240);
    await sync.patchTransactionsSynced(UID, ids, { account: 'cc' });
    expect(await readValue()).toBe(240);
    await sync.deleteTransactionsSynced(UID, ids);
    expect(await readValue()).toBe(0);
  });

  it('creates (stamped) then DELETES a source-less deposit; currentValue reverts, doc gone', async () => {
    // Source-less deposit 300, TFR 200 (account '') — like "TFR / datore".
    await sync.createTransactionsSynced(UID, [{
      type: 'investment', direction: 'in', description: 'Versamento TFR',
      amount: 300, date: '2026-07-01', category: 'fondo', account: '', tfr: 200,
    }]);

    const col = collection(db, 'users', UID, 'transactions');
    const afterCreate = await getDocs(col);
    expect(afterCreate.size).toBe(1);
    const created = afterCreate.docs[0];
    // Managed: full amount applied to currentValue regardless of account/TFR.
    expect(created.data().valueEffect).toMatchObject({ category: 'fondo', delta: 300 });

    expect(await readValue()).toBe(300);

    // DELETE — this is the operation the user reports as broken.
    await sync.deleteTransactionsSynced(UID, [created.id]);

    const afterDelete = await getDocs(col);
    expect(afterDelete.size).toBe(0); // the movement is really gone

    expect(await readValue()).toBe(0); // effect reverted exactly
  });

  it('deletes a WITH-account deposit + its commission (group) atomically', async () => {
    // Deposit 500 from account with a 5 fee (linked by groupId).
    await sync.createTransactionsSynced(UID, [
      { type: 'investment', direction: 'in', description: 'PAC', amount: 500, date: '2026-07-02', category: 'fondo', account: 'cc', groupId: 'g1' },
      { type: 'expense', description: 'Commissione · PAC', amount: 5, date: '2026-07-02', category: 'casa', account: 'cc', groupId: 'g1' },
    ]);
    const col = collection(db, 'users', UID, 'transactions');
    const docs = (await getDocs(col)).docs;
    const dep = docs.find(d => d.data().type === 'investment')!;
    const fee = docs.find(d => d.data().type === 'expense')!;

    const cvBefore = await readValue();

    await sync.replaceGroupSynced(UID, [dep.id, fee.id], []);

    const after = await getDocs(col);
    expect(after.docs.some(d => d.id === dep.id || d.id === fee.id)).toBe(false);
    expect(await readValue()).toBe(cvBefore - 500);
  });

  it('preserves legacy values and metadata while applying and reverting a movement', async () => {
    // Settings shaped like a real long-lived account: legacy ignored field,
    // extra toggles, and an investment category carrying subscriptionDate.
    await seed({
      categories: [
        { id: 'fondo', label: 'Fondo pensione', icon: '🛡️', color: '#8FB0A0', kind: 'investment', fundType: 'pension', subscriptionDate: '2020-01-15', currentValue: 125 },
        { id: 'casa', label: 'Casa', icon: '🏠', color: '#ccc', kind: 'expense' },
      ],
      accounts: [{ id: 'cc', label: 'Conto', icon: '🏦', color: '#888' }],
      theme: 'system',
      insightDepth: 'advanced',
      enableInvestments: true,
      includeInvestments: true,
      enableBudget: true,
      aiEnabled: false,
      countInvestmentsInExpenses: true, // LEGACY field, ignored by the app
    }, true);

    await sync.createTransactionsSynced(UID, [{
      type: 'investment', direction: 'in', description: 'Versamento', amount: 250,
      date: '2026-07-03', category: 'fondo', account: '', tfr: 100, statsSpreadMonths: 6,
    }]);
    const col = collection(db, 'users', UID, 'transactions');
    const created = (await getDocs(col)).docs[0];
    expect(await readValue()).toBe(375);

    await sync.deleteTransactionsSynced(UID, [created.id]);

    expect((await getDocs(col)).size).toBe(0);
    const s2 = await getDoc(doc(db, 'users', UID, 'meta', 'settings'));
    expect(await readValue()).toBe(125);
    expect(s2.data()!.categories[0]).toMatchObject({ currentValue: 125, subscriptionDate: '2020-01-15' });
    // Legacy field survives untouched (no destructive migration).
    expect(s2.data()!.countInvestmentsInExpenses).toBe(true);
  });

  it('MODAL path: replaceGroupSynced deletes a source-less investment (mustSync:true)', async () => {
    // Exactly what the modal produces for an investment delete:
    // handleSave → tx.replaceGroup([id], []) → replaceGroupSynced(uid, [id], [], {mustSync:true}).
    await sync.createTransactionsSynced(UID, [{
      type: 'investment', direction: 'in', description: 'Senza conto', amount: 150,
      date: '2026-07-05', category: 'fondo', account: '',
    }]);
    const col = collection(db, 'users', UID, 'transactions');
    const dep = (await getDocs(col)).docs.find(d => d.data().description === 'Senza conto')!;
    const cvBefore = await readValue();

    await sync.replaceGroupSynced(UID, [dep.id], [], { mustSync: true });

    expect((await getDocs(col)).docs.some(d => d.id === dep.id)).toBe(false);
    expect(await readValue()).toBe(cvBefore - 150);
  });

  it('non-investment delete uses the offline-safe batch path (mustSync:false)', async () => {
    await sync.createTransactionsSynced(UID, [{
      type: 'expense', description: 'Spesa', amount: 20, date: '2026-07-04', category: 'casa', account: 'cc',
    }]);
    const col = collection(db, 'users', UID, 'transactions');
    const exp = (await getDocs(col)).docs.find(d => d.data().type === 'expense')!;
    // mustSync:false → plainWrite batch delete, no settings read/revert needed.
    await sync.deleteTransactionsSynced(UID, [exp.id], { mustSync: false });
    expect((await getDocs(col)).docs.some(d => d.id === exp.id)).toBe(false);
  });
});

afterAll(async () => { await env?.cleanup(); await deleteApp(app); });
