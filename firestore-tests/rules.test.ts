/**
 * Firestore security-rules tests (run against the Firestore emulator).
 *
 *   npm --prefix firestore-tests install
 *   npm --prefix firestore-tests run test:emulator   # needs firebase-tools + Java
 *
 * Validates the hardened ../firestore.rules WITHOUT touching production:
 *  - per-user isolation,
 *  - transaction validation (types/enums/ranges/lengths, non-breaking),
 *  - forecastSnapshots write-once,
 *  - derived/encouraging owner-only + payload,
 *  - feedback create/read,
 *  - expenseTokens fully denied to clients.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, afterAll, beforeEach, describe, it, expect } from 'vitest';
import { readMonthlyBudget, saveMonthlyBudget, editLegacyBudget, revisionOf } from '../sunny/src/features/budget/monthlyBudgetStore';
import { insertCatalogEmojiInto, subscribeCatalogFrom } from '../sunny/src/shared/emojiCatalogStore';
import {
  initializeTestEnvironment, assertSucceeds, assertFails,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { collection, doc, setDoc, getDoc, getDocs, deleteDoc, updateDoc, serverTimestamp, Timestamp, writeBatch } from 'firebase/firestore';

let env: RulesTestEnvironment;
const A = 'userA';
const B = 'userB';
const ADMIN = 'qPtCOJGRrwOZ2EfjxMHwW6ZISXX2';

const validTxn = (over: Record<string, unknown> = {}) => ({
  date: '2026-06-15', description: 'Spesa', amount: 12.5,
  type: 'expense', category: 'spesa', account: 'cc', createdAt: Date.now(), ...over,
});

const here = fileURLToPath(new URL('.', import.meta.url));

beforeAll(async () => {
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? ''))
    throw new Error('Rules tests require a local Firestore emulator.');
  env = await initializeTestEnvironment({
    projectId: 'demo-sunny-piano',
    firestore: { rules: readFileSync(resolve(here, '../firestore.rules'), 'utf8') },
  });
});
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const dbOf = (uid: string | null) =>
  (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();

describe('global emoji catalog', () => {
  const entry = (over: Record<string, unknown> = {}) => ({ emoji: '🦦', createdAt: serverTimestamp(), ...over });

  it('admin creates; every signed-in user can read and list; anonymous users cannot', async () => {
    await assertSucceeds(setDoc(doc(dbOf(ADMIN), 'emojiCatalog/1f9a6'), entry()));
    const read = await assertSucceeds(getDoc(doc(dbOf(A), 'emojiCatalog/1f9a6')));
    expect(read.data()?.emoji).toBe('🦦');
    await assertSucceeds(getDocs(collection(dbOf(B), 'emojiCatalog')));
    await assertFails(getDoc(doc(dbOf(null), 'emojiCatalog/1f9a6')));
    await assertFails(getDocs(collection(dbOf(null), 'emojiCatalog')));
  });

  it('regular users and anonymous users cannot create', async () => {
    for (const uid of [A, B, null])
      await assertFails(setDoc(doc(dbOf(uid), 'emojiCatalog/1f9a6'), entry()));
  });

  it('updates and deletes remain forbidden to admins and regular users', async () => {
    await assertSucceeds(setDoc(doc(dbOf(ADMIN), 'emojiCatalog/1f9a6'), entry()));
    for (const uid of [ADMIN, A]) {
      await assertFails(updateDoc(doc(dbOf(uid), 'emojiCatalog/1f9a6'), { emoji: '🦭' }));
      await assertFails(deleteDoc(doc(dbOf(uid), 'emojiCatalog/1f9a6')));
    }
  });

  it('rejects unknown fields, missing or forged time, invalid types and empty or oversized emoji', async () => {
    const db = dbOf(ADMIN);
    const invalid = [entry({ extra: true }), { emoji: '🦦' }, { createdAt: serverTimestamp() },
      entry({ createdAt: Timestamp.fromMillis(1) }), entry({ createdAt: 1 }),
      entry({ emoji: '' }), entry({ emoji: 3 }), entry({ emoji: '🦦'.repeat(65) })];
    for (let i = 0; i < invalid.length; i++)
      await assertFails(setDoc(doc(db, `emojiCatalog/bad-${i}`), invalid[i]));
  });

  it('production repository stores a deterministic id and only one concurrent presentation variant', async () => {
    const db = dbOf(ADMIN);
    const results = await Promise.allSettled([insertCatalogEmojiInto(db, '🦦'), insertCatalogEmojiInto(db, '🦦️')]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const failure = results.find(result => result.status === 'rejected');
    expect(failure?.status === 'rejected' && failure.reason.message).toMatch(/già presente/i);
    const docs = await getDocs(collection(dbOf(A), 'emojiCatalog'));
    expect(docs.size).toBe(1);
    expect(docs.docs[0].id).toBe('1f9a6');
    expect(docs.docs[0].data().createdAt).toBeInstanceOf(Timestamp);
    await expect(insertCatalogEmojiInto(db, '🦦')).rejects.toThrow(/già presente/i);
  });

  it('production subscription receives additions made by the admin', async () => {
    let stop = () => {};
    try {
      const received = new Promise<string[]>((resolve, reject) => {
        stop = subscribeCatalogFrom(dbOf(A), emojis => { if (emojis.includes('🦦')) resolve(emojis); }, reject);
      });
      void received.catch(() => {}); // Awaited below, after the write completes.
      await insertCatalogEmojiInto(dbOf(ADMIN), '🦦');
      expect(await received).toEqual(['🦦']);
    } finally { stop(); }
  });
});

describe('planningV3 validation',()=>{
  const plan=(v:unknown)=>({month:'2026-10',savingsTarget:0,categoryBudgets:{},incomeBudgets:{},investmentBudgets:{},
    status:'draft',source:'manual',revision:1,planningV3:v});
  const valid={schemaVersion:1,inputsReviewedAt:1,cashInvestmentBudgets:{pension:200,zero:0}};
  it('accepts explicit zero and owner, denies other uid and invalid fields',async()=>{
    const db=dbOf(A);
    await assertSucceeds(setDoc(doc(db,`users/${A}/budgetHistory/2026-10`),plan(valid)));
    await assertFails(setDoc(doc(db,`users/${B}/budgetHistory/2026-10`),plan(valid)));
    await assertFails(getDoc(doc(db,`users/${B}/budgetHistory/2026-10`)));
    for(const bad of [{...valid,schemaVersion:2},{...valid,inputsReviewedAt:-1},{...valid,inputsReviewedAt:Infinity},
      {...valid,cashInvestmentBudgets:{x:-1}},{...valid,cashInvestmentBudgets:{x:NaN}},{...valid,cashInvestmentBudgets:{x:Infinity}},
      {...valid,cashInvestmentBudgets:{x:'200'}},{...valid,cashInvestmentBudgets:[]}]){
      await assertFails(setDoc(doc(db,`users/${A}/budgetHistory/2026-10`),plan(bad)));
      await assertFails(setDoc(doc(db,`users/${A}/meta/budget`),plan(bad)));
    }
  });
  it('checks every value, including the last of 50 targets',async()=>{
    const cash=Object.fromEntries(Array.from({length:50},(_,i)=>['c'+i,100]));
    await assertSucceeds(setDoc(doc(dbOf(A),`users/${A}/budgetHistory/2026-10`),plan({...valid,cashInvestmentBudgets:cash})));
    cash.c49=-1;
    await assertFails(setDoc(doc(dbOf(A),`users/${A}/budgetHistory/2026-10`),plan({...valid,cashInvestmentBudgets:cash})));
  });
});

describe('production budget repository on real emulator transactions', () => {
  const path = 'users/userA/budgetHistory/2026-10';
  const mirror = 'users/userA/meta/budget';
  const now = new Date(2026, 9, 10);

  it('does not partially write a rejected edit', async () => {
    const db = dbOf(A);
    const base = await readMonthlyBudget(db as any, A, '2026-10');
    const invalid = { ...base, savingsTarget: 999, planningV3: {
      schemaVersion: 1 as const, inputsReviewedAt: 1, cashInvestmentBudgets: {}, unknown: true,
    } };
    await expect(saveMonthlyBudget(db as any, A, '2026-10', invalid, null, now)).rejects.toThrow();
    expect((await getDoc(doc(db, path))).exists()).toBe(false);
    expect((await getDoc(doc(db, mirror))).exists()).toBe(false);
  }, 30000);

  it('loads legacy partial onboarding preferences without writing during login', async () => {
    const db = dbOf(A);
    await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), mirror), { savingsTarget: 350 }));
    const plan = await readMonthlyBudget(db as any, A, '2026-10');
    expect(plan).toMatchObject({ savingsTarget: 350, isPreview: true, suggestionAccepted: false });
    expect((await getDoc(doc(db, path))).exists()).toBe(false);
    expect((await getDoc(doc(db, mirror))).data()).toEqual({ savingsTarget: 350 });
  });

  it('uses the preplanned month and never rewrites the legacy fallback at rollover', async () => {
    const db = dbOf(A);
    const base = await readMonthlyBudget(db as any, A, '2026-10');
    await saveMonthlyBudget(db as any, A, '2026-11', { ...base, month: '2026-11', savingsTarget: 777 }, null, now);
    expect(await readMonthlyBudget(db as any, A, '2026-11')).toMatchObject({ savingsTarget: 777, revision: 1 });
    expect((await getDoc(doc(db, mirror))).exists()).toBe(false);
  });

  it('rejects concurrent creates and stale revisions, including legacy clients', async () => {
    const db = dbOf(A);
    const draft = await readMonthlyBudget(db as any, A, '2026-10');
    const results = await Promise.allSettled([
      saveMonthlyBudget(db as any, A, '2026-10', { ...draft, savingsTarget: 400 }, revisionOf(draft), now),
      saveMonthlyBudget(db as any, A, '2026-10', { ...draft, savingsTarget: 450 }, revisionOf(draft), now),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    await assertFails(updateDoc(doc(db, path), { savingsTarget: 999 }));
    expect((await getDoc(doc(db, path))).data()?.revision).toBe(1);
  });
});

describe('per-user isolation', () => {
  it('A cannot read or write B transactions', async () => {
    const db = dbOf(A);
    await assertFails(setDoc(doc(db, `users/${B}/transactions/x`), validTxn()));
    await assertFails(getDoc(doc(db, `users/${B}/transactions/x`)));
  });
  it('unauthenticated is denied everywhere', async () => {
    const db = dbOf(null);
    await assertFails(setDoc(doc(db, `users/${A}/transactions/x`), validTxn()));
  });
});

describe('transaction validation', () => {
  it('accepts a valid expense (incl. createdAt number)', async () => {
    await assertSucceeds(setDoc(doc(dbOf(A), `users/${A}/transactions/t1`), validTxn()));
  });
  it('accepts empty account (source-less investment) and valid recurring', async () => {
    const db = dbOf(A);
    await assertSucceeds(setDoc(doc(db, `users/${A}/transactions/t2`),
      validTxn({ type: 'investment', account: '', direction: 'in' })));
    await assertSucceeds(setDoc(doc(db, `users/${A}/transactions/t3`),
      validTxn({ recurring: { freq: 'monthly' } })));
    await assertSucceeds(setDoc(doc(db, `users/${A}/transactions/t4`),
      validTxn({ recurring: { freq: 'yearly', until: '2027-12-31' } })));
  });
  it('rejects amount <= 0 and > 1e9', async () => {
    const db = dbOf(A);
    await assertFails(setDoc(doc(db, `users/${A}/transactions/b1`), validTxn({ amount: 0 })));
    await assertFails(setDoc(doc(db, `users/${A}/transactions/b2`), validTxn({ amount: -5 })));
    await assertFails(setDoc(doc(db, `users/${A}/transactions/b3`), validTxn({ amount: 2000000000 })));
  });
  it('rejects invalid type, malformed date, bad recurring freq, shared>amount', async () => {
    const db = dbOf(A);
    await assertFails(setDoc(doc(db, `users/${A}/transactions/b4`), validTxn({ type: 'nope' })));
    await assertFails(setDoc(doc(db, `users/${A}/transactions/b5`), validTxn({ date: '15/06/2026' })));
    await assertFails(setDoc(doc(db, `users/${A}/transactions/b6`), validTxn({ recurring: { freq: 'fortnightly' } })));
    await assertFails(setDoc(doc(db, `users/${A}/transactions/b7`), validTxn({ shared: 999 })));
  });
  it('accepts a valid investment effect only with a fresh marker in the same commit', async () => {
    const db = dbOf(A);
    const marker = doc(db, 'users', A, 'meta', 'investmentValueCommit');
    const movement = doc(db, 'users', A, 'transactions', 'v1');
    const stamped = validTxn({ type: 'investment', direction: 'out', valueDelta: -500,
      valueEffect: { category: 'etf', delta: -500, appliedAt: Date.now() } });
    await assertFails(setDoc(movement, stamped));
    await assertFails(setDoc(marker, { at: Timestamp.fromMillis(0) }));
    await assertFails(setDoc(doc(dbOf(B), marker.path), { at: serverTimestamp() }));
    const commit = writeBatch(db);
    commit.set(marker, { at: serverTimestamp() });
    commit.set(movement, stamped);
    await assertSucceeds(commit.commit());
    await assertFails(deleteDoc(movement));
    await assertFails(updateDoc(movement, { amount: 10 }));

    for (const bad of [
      { ...stamped, valueDelta: 'tanto' },
      { ...stamped, valueEffect: { category: 'etf', delta: 'boh', appliedAt: 1 } },
      { ...stamped, valueEffect: { category: 'etf', delta: 10, appliedAt: 1, extra: true } },
    ]) {
      const malformed = writeBatch(db);
      malformed.set(marker, { at: serverTimestamp() });
      malformed.set(movement, bad);
      await assertFails(malformed.commit());
    }
  });

  it('accepts statsSpreadMonths 2–120 (int) and valuePending bool, rejects malformed', async () => {
    const db = dbOf(A);
    await assertSucceeds(setDoc(doc(db, `users/${A}/transactions/sp1`),
      validTxn({ type: 'investment', direction: 'in', statsSpreadMonths: 12 })));
    await assertSucceeds(setDoc(doc(db, `users/${A}/transactions/sp2`),
      validTxn({ type: 'investment', direction: 'in', statsSpreadMonths: 2 })));
    await assertSucceeds(setDoc(doc(db, `users/${A}/transactions/sp3`),
      validTxn({ type: 'investment', direction: 'in', statsSpreadMonths: 120 })));
    await assertFails(setDoc(doc(db, `users/${A}/transactions/spb1`),
      validTxn({ statsSpreadMonths: 1 })));
    await assertFails(setDoc(doc(db, `users/${A}/transactions/spb2`),
      validTxn({ statsSpreadMonths: 121 })));
    await assertFails(setDoc(doc(db, `users/${A}/transactions/spb3`),
      validTxn({ statsSpreadMonths: 6.5 })));
    await assertFails(setDoc(doc(db, `users/${A}/transactions/spb4`),
      validTxn({ statsSpreadMonths: 'dodici' })));
    // valuePending: boolean marker of a deferred (future-dated) investment effect.
    await assertSucceeds(setDoc(doc(db, `users/${A}/transactions/vp1`),
      validTxn({ type: 'investment', direction: 'in', date: '2027-01-01', valuePending: true })));
    await assertFails(setDoc(doc(db, `users/${A}/transactions/vpb1`),
      validTxn({ valuePending: 'yes' })));
  });

  it('accepts refunds (type refund + refundOf), rejects malformed refundOf', async () => {
    const db = dbOf(A);
    await assertSucceeds(setDoc(doc(db, `users/${A}/transactions/rf1`),
      validTxn({ type: 'refund', refundOf: 'expense-123', amount: 30 })));
    // refundOf resta facoltativo a livello di regole (il legame è client-side)
    await assertSucceeds(setDoc(doc(db, `users/${A}/transactions/rf2`),
      validTxn({ type: 'refund', amount: 30 })));
    await assertFails(setDoc(doc(db, `users/${A}/transactions/rfb1`),
      validTxn({ type: 'refund', refundOf: 42 })));
    await assertFails(setDoc(doc(db, `users/${A}/transactions/rfb2`),
      validTxn({ type: 'refund', refundOf: 'x'.repeat(129) })));
    // un tipo inventato resta rifiutato
    await assertFails(setDoc(doc(db, `users/${A}/transactions/rfb3`),
      validTxn({ type: 'storno' })));
  });

  it('legacy docs stay valid: no new field is required', async () => {
    // Pre-feature documents carry none of statsSpreadMonths / valuePending /
    // valueEffect / tfr — they must keep writing (edits) without any migration.
    await assertSucceeds(setDoc(doc(dbOf(A), `users/${A}/transactions/legacy1`),
      validTxn({ type: 'investment', direction: 'in' })));
  });

  it('accepts Shortcut provenance and rejects malformed source metadata', async () => {
    const db = dbOf(A);
    await assertSucceeds(setDoc(doc(db, `users/${A}/transactions/ap1`),
      validTxn({ source: 'apple_pay', sourceId: 'pending-123' })));
    await assertSucceeds(setDoc(doc(db, `users/${A}/transactions/sc1`),
      validTxn({ source: 'shortcut' })));
    await assertFails(setDoc(doc(db, `users/${A}/transactions/apb1`),
      validTxn({ source: 'wallet' })));
    await assertFails(setDoc(doc(db, `users/${A}/transactions/apb2`),
      validTxn({ source: 'apple_pay', sourceId: 'x'.repeat(129) })));
  });

  it('accepts valid seriesMeta (subscription / installment), rejects malformed', async () => {
    const db = dbOf(A);
    await assertSucceeds(setDoc(doc(db, `users/${A}/transactions/s1`),
      validTxn({ recurring: { freq: 'monthly' }, seriesId: 's', seriesMeta: { kind: 'subscription', createdAt: 1 } })));
    await assertSucceeds(setDoc(doc(db, `users/${A}/transactions/s2`),
      validTxn({ recurring: { freq: 'monthly', until: '2027-12-15' }, seriesId: 'r',
        seriesMeta: { kind: 'installment', installment: { totalAmount: 2400, totalInstallments: 24, firstDate: '2026-01-15' } } })));
    // instance without a rule still carries the badge meta
    await assertSucceeds(setDoc(doc(db, `users/${A}/transactions/s3`),
      validTxn({ seriesId: 's', seriesMeta: { kind: 'subscription' } })));
    await assertFails(setDoc(doc(db, `users/${A}/transactions/sb1`),
      validTxn({ seriesMeta: { kind: 'weird' } })));
    await assertFails(setDoc(doc(db, `users/${A}/transactions/sb2`),
      validTxn({ seriesMeta: { kind: 'installment', installment: { totalAmount: -5, totalInstallments: 24, firstDate: '2026-01-15' } } })));
    await assertFails(setDoc(doc(db, `users/${A}/transactions/sb3`),
      validTxn({ seriesMeta: { kind: 'installment', installment: { totalAmount: 100, totalInstallments: 0, firstDate: '2026-01-15' } } })));
  });
});

describe('forecastSnapshots (write-once)', () => {
  it('allows create, denies delete', async () => {
    const db = dbOf(A);
    const ref = doc(db, `users/${A}/forecastSnapshots/2026-06_15`);
    await assertSucceeds(setDoc(ref, { monthKey: '2026-06', snapshotDay: 15, actual: 100, predicted: 110 }));
    await assertFails(deleteDoc(ref));
  });
  it('rejects malformed payloads (bad monthKey / snapshotDay / metrics)', async () => {
    const db = dbOf(A);
    await assertFails(setDoc(doc(db, `users/${A}/forecastSnapshots/x1`),
      { monthKey: 'giugno', snapshotDay: 15, actual: 100, predicted: 110 }));
    await assertFails(setDoc(doc(db, `users/${A}/forecastSnapshots/x2`),
      { monthKey: '2026-06', snapshotDay: 42, actual: 100, predicted: 110 }));
    await assertFails(setDoc(doc(db, `users/${A}/forecastSnapshots/x3`),
      { monthKey: '2026-06', snapshotDay: 15, actual: 'cento', predicted: 110 }));
  });
});

describe('meta/* specific rules', () => {
  it('settings: only the owner can read and every client write is denied', async () => {
    const path = 'users/userA/meta/settings';
    await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), path), {
      categories: [], accounts: [], settingsRevision: 4, theme: 'dark',
    }));
    const ref = doc(dbOf(A), path);
    await assertSucceeds(getDoc(ref));
    const root = doc(dbOf(A), 'users', A);
    await assertSucceeds(setDoc(root, { test: true }));
    await assertFails(deleteDoc(root));
    await assertFails(getDoc(doc(dbOf(B), path)));
    await assertFails(setDoc(ref, { categories: [], settingsRevision: 5 }));
    await assertFails(updateDoc(ref, { theme: 'light', settingsRevision: 5 }));
    await assertFails(deleteDoc(ref));
    await assertFails(setDoc(doc(dbOf(B), 'users/userB/meta/settings'), { settingsRevision: 0 }));
  });
  it('history is invisible and immutable even for clients with an admin claim', async () => {
    const path = 'users/userA/settingsVersions/0';
    await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), path), { uid: A }));
    for (const db of [dbOf(A), dbOf(B), env.authenticatedContext(ADMIN, { settingsAdmin: true }).firestore()]) {
      await assertFails(getDoc(doc(db, path)));
      await assertFails(updateDoc(doc(db, path), { stamp: 1 }));
      await assertFails(deleteDoc(doc(db, path)));
      await assertFails(setDoc(doc(db, 'users/userA/settingsVersions/1'), { uid: A }));
    }
  });
  it('legacy budget and reminder preferences are read-only; FCM token updates remain supported', async () => {
    const budget = 'users/userA/meta/budget', push = 'users/userA/meta/push';
    await env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), budget), { savingsTarget: 5 });
      await setDoc(doc(ctx.firestore(), push), { reminders: { monthly: false } });
    });
    const db = dbOf(A);
    await assertSucceeds(getDoc(doc(db, budget)));
    await assertFails(setDoc(doc(db, budget), { savingsTarget: 500 }));
    await assertSucceeds(setDoc(doc(db, push), { tokens: { sample: true } }, { merge: true }));
    await assertFails(setDoc(doc(db, push), { reminders: { monthly: true } }, { merge: true }));
  });
  it('aiCoach: client read ok, client write denied (Admin SDK only)', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `users/${A}/meta/aiCoach`), { dailyCount: 3 });
    });
    const db = dbOf(A);
    await assertSucceeds(getDoc(doc(db, `users/${A}/meta/aiCoach`)));
    await assertFails(setDoc(doc(db, `users/${A}/meta/aiCoach`), { dailyCount: 0 }));
  });
  it('unknown legacy meta doc keeps owner-only access', async () => {
    const db = dbOf(A);
    await assertSucceeds(setDoc(doc(db, `users/${A}/meta/legacyThing`), { anything: true }));
    await assertFails(setDoc(doc(dbOf(B), `users/${A}/meta/legacyThing`), { anything: true }));
  });
});

describe('wealthSnapshots', () => {
  const snap = (over: Record<string, unknown> = {}) => ({
    dateKey: '2026-07-10', version: 1, totalNetWorth: 1000, cash: 400,
    investments: 600, source: 'live', ...over,
  });
  it('blocks older clients from overwriting a snapshot on login, but allows explicit regeneration', async () => {
    const db = dbOf(A);
    const ref = doc(db, 'users', A, 'wealthSnapshots', '2026-07-10');
    const marker = doc(db, 'users', A, 'meta', 'wealthSnapshotEdit');
    const updated = snap({ cash: 410, totalNetWorth: 1010 });
    await assertSucceeds(setDoc(ref, snap()));
    await assertFails(setDoc(ref, updated));
    await assertFails(setDoc(marker, { at: Timestamp.fromMillis(0) }));
    expect((await getDoc(ref)).data()).toEqual(snap());

    const regenerate = writeBatch(db);
    regenerate.set(marker, { at: serverTimestamp() });
    regenerate.set(ref, updated);
    await assertSucceeds(regenerate.commit());
    expect((await getDoc(ref)).data()).toEqual(updated);
    await assertFails(setDoc(ref, snap()));
    await assertFails(deleteDoc(ref));
  });
  it('rejects id/dateKey mismatch, bad source, non-numeric values', async () => {
    const db = dbOf(A);
    await assertFails(setDoc(doc(db, `users/${A}/wealthSnapshots/2026-07-10`), snap({ dateKey: '2026-07-09' })));
    await assertFails(setDoc(doc(db, `users/${A}/wealthSnapshots/2026-07-10`), snap({ source: 'guess' })));
    await assertFails(setDoc(doc(db, `users/${A}/wealthSnapshots/2026-07-10`), snap({ cash: 'molti' })));
    await assertFails(setDoc(doc(db, `users/${A}/wealthSnapshots/not-a-date`), snap({ dateKey: 'not-a-date' })));
  });
  it('non-owner denied', async () => {
    await assertFails(setDoc(doc(dbOf(B), `users/${A}/wealthSnapshots/2026-07-10`), snap()));
    await assertFails(getDoc(doc(dbOf(B), `users/${A}/wealthSnapshots/2026-07-10`)));
  });
});

describe('monthlyPlans', () => {
  const plan = (over: Record<string, unknown> = {}) => ({
    month: '2026-07', version: 1, expectedIncome: 2400, savingsTarget: 500,
    categoryBudgets: { spesa: 300 }, plannedEvents: [], status: 'draft',
    source: 'manual', revision: 1, ...over,
  });
  it('owner write ok; id/month mismatch and bad enums rejected', async () => {
    const db = dbOf(A);
    await assertSucceeds(setDoc(doc(db, `users/${A}/monthlyPlans/2026-07`), plan()));
    await assertFails(setDoc(doc(db, `users/${A}/monthlyPlans/2026-08`), plan()));
    await assertFails(setDoc(doc(db, `users/${A}/monthlyPlans/2026-07`), plan({ status: 'maybe' })));
    await assertFails(setDoc(doc(db, `users/${A}/monthlyPlans/2026-07`), plan({ expectedIncome: -1 })));
  });
  it('non-owner denied', async () => {
    await assertFails(setDoc(doc(dbOf(B), `users/${A}/monthlyPlans/2026-07`), plan()));
  });
});

describe('derived/monthlyAggregates', () => {
  it('owner can write a versioned doc; malformed and non-owner denied', async () => {
    const db = dbOf(A);
    await assertSucceeds(setDoc(doc(db, `users/${A}/derived/monthlyAggregates`),
      { version: 1, lastMonth: '2026-06', months: [], generatedAt: Date.now() }));
    await assertFails(setDoc(doc(db, `users/${A}/derived/monthlyAggregates`),
      { version: 'uno', months: [] }));
    await assertFails(setDoc(doc(dbOf(B), `users/${A}/derived/monthlyAggregates`),
      { version: 1, months: [] }));
  });
});

describe('derived/encouraging', () => {
  it('owner can write a valid payload; other derived docs denied', async () => {
    const db = dbOf(A);
    await assertSucceeds(setDoc(doc(db, `users/${A}/derived/encouraging`),
      { items: [{ title: 't', detail: 'd', minDepth: 'medium' }] }));
    await assertFails(setDoc(doc(db, `users/${A}/derived/other`), { items: [] }));
  });
  it('non-owner denied', async () => {
    await assertFails(setDoc(doc(dbOf(B), `users/${A}/derived/encouraging`), { items: [] }));
  });
});

describe('feedback', () => {
  const fb = (over: Record<string, unknown> = {}) => ({
    userId: A, userEmail: null, type: 'idea', text: 'ciao', appVersion: '1.0.0',
    createdAt: Date.now(), createdAtServer: Date.now(), ...over,
  });
  it('create with own uid ok; other uid denied; bad type denied', async () => {
    const db = dbOf(A);
    await assertSucceeds(setDoc(doc(db, 'feedback/f1'), fb()));
    await assertFails(setDoc(doc(db, 'feedback/f2'), fb({ userId: B })));
    await assertFails(setDoc(doc(db, 'feedback/f3'), fb({ type: 'spam' })));
  });
  it('only admin can read feedback', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'feedback/f4'), fb());
    });
    await assertFails(getDoc(doc(dbOf(A), 'feedback/f4')));
    await assertSucceeds(getDoc(doc(dbOf(ADMIN), 'feedback/f4')));
  });
});

describe('expenseTokens', () => {
  it('client cannot read or write', async () => {
    const db = dbOf(A);
    await assertFails(getDoc(doc(db, 'expenseTokens/abc')));
    await assertFails(setDoc(doc(db, 'expenseTokens/abc'), { uid: A }));
  });
});

describe('Apple Pay pending inbox', () => {
  const pending = (over: Record<string, unknown> = {}) => ({
    schemaVersion: 1, eventId: 'evt-1', source: 'apple_pay', status: 'pending',
    amount: 12.5, currency: 'EUR', date: '2026-08-29', merchant: 'Negozio',
    description: 'Negozio', cardKey: 'card-key', cardLabel: 'Visa',
    receivedAt: Date.now(), ...over,
  });

  async function seed(id: string) {
    await env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), `users/${A}/applePayPending/${id}`), pending());
    });
  }

  it('owner can read and confirm, but cannot create directly', async () => {
    await seed('p1');
    const db = dbOf(A);
    const ref = doc(db, `users/${A}/applePayPending/p1`);
    await assertSucceeds(getDoc(ref));
    await assertFails(setDoc(doc(db, `users/${A}/applePayPending/direct`), pending()));
    await assertSucceeds(updateDoc(ref, {
      status: 'confirmed', confirmedAt: Date.now(), confirmedTransactionIds: ['t1'],
    }));
    // Terminal state: a second confirmation/update is denied.
    await assertFails(updateDoc(ref, { confirmedAt: Date.now() + 1 }));
  });

  it('owner can ignore; captured data and other users remain protected', async () => {
    await seed('p2');
    const own = doc(dbOf(A), `users/${A}/applePayPending/p2`);
    await assertFails(updateDoc(own, { amount: 1 }));
    await assertSucceeds(updateDoc(own, { status: 'ignored', ignoredAt: Date.now() }));
    await assertFails(getDoc(doc(dbOf(B), `users/${A}/applePayPending/p2`)));
  });
});

describe('metric events', () => {
  const ev = (over: Record<string, unknown> = {}) => ({ name: 'app_open', ts: Date.now(), ...over });

  it('owner can create an allow-listed event and read own events', async () => {
    const db = dbOf(A);
    await assertSucceeds(setDoc(doc(db, `users/${A}/events/e1`), ev()));
    await assertSucceeds(getDoc(doc(db, `users/${A}/events/e1`)));
  });
  it('rejects a name outside the allowlist', async () => {
    await assertFails(setDoc(doc(dbOf(A), `users/${A}/events/e2`), ev({ name: 'evil' })));
  });
  it('rejects an extra field (only name+ts allowed)', async () => {
    await assertFails(setDoc(doc(dbOf(A), `users/${A}/events/e3`), ev({ amount: 100 })));
  });
  it('rejects a non-number ts', async () => {
    await assertFails(setDoc(doc(dbOf(A), `users/${A}/events/e4`), ev({ ts: 'now' })));
  });
  it('another user cannot create or read', async () => {
    const db = dbOf(B);
    await assertFails(setDoc(doc(db, `users/${A}/events/e5`), ev()));
    await assertFails(getDoc(doc(db, `users/${A}/events/e5`)));
  });
  it('update and delete are denied to the owner (purge is Admin SDK)', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `users/${A}/events/e6`), ev());
    });
    const db = dbOf(A);
    await assertFails(setDoc(doc(db, `users/${A}/events/e6`), ev({ ts: Date.now() + 1 }))); // update
    await assertFails(deleteDoc(doc(db, `users/${A}/events/e6`)));
  });
});

describe('metrics (daily aggregate)', () => {
  it('client write denied; admin read ok; non-admin read denied', async () => {
    await assertFails(setDoc(doc(dbOf(A), 'metrics/2026-06-23'), { dau: 1 }));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'metrics/2026-06-23'), { date: '2026-06-23', dau: 5 });
    });
    await assertFails(getDoc(doc(dbOf(A), 'metrics/2026-06-23')));
    await assertSucceeds(getDoc(doc(dbOf(ADMIN), 'metrics/2026-06-23')));
  });
});

describe('automatic investment canonical documents',()=>{
 it('only admin owner reads; every client is denied canonical writes',async()=>{
  const path=`users/${ADMIN}/investmentPositions/g`;
  await env.withSecurityRulesDisabled(async c=>{await setDoc(doc(c.firestore(),path),{categoryId:'g'});});
  await assertSucceeds(getDoc(doc(dbOf(ADMIN),path)));
  await assertFails(getDoc(doc(dbOf(A),path)));
  await assertFails(setDoc(doc(dbOf(ADMIN),path),{categoryId:'g',revision:2}));
  await assertFails(setDoc(doc(dbOf(ADMIN),`users/${ADMIN}/meta/investmentAutomation`),{enabled:true}));
 });
 it('linked investment transactions are server-only while ordinary manual positions remain writable',async()=>{
  await env.withSecurityRulesDisabled(async c=>{await setDoc(doc(c.firestore(),`users/${ADMIN}/investmentPositions/g`),{categoryId:'g'});await setDoc(doc(c.firestore(),`users/${ADMIN}/transactions/a`),validTxn({type:'investment',category:'g'}));});
  await assertFails(setDoc(doc(dbOf(ADMIN),`users/${ADMIN}/transactions/b`),validTxn({type:'investment',category:'g'})));
  await assertFails(updateDoc(doc(dbOf(ADMIN),`users/${ADMIN}/transactions/a`),{amount:50}));
  await assertFails(deleteDoc(doc(dbOf(ADMIN),`users/${ADMIN}/transactions/a`)));
  await assertSucceeds(setDoc(doc(dbOf(ADMIN),`users/${ADMIN}/transactions/m`),validTxn({type:'investment',category:'manual'})));
 });
});
