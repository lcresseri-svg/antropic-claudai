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
  getFirestore, connectFirestoreEmulator, doc, getDoc, collection, getDocs,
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
