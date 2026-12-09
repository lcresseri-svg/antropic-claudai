import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { disableNetwork, doc, enableNetwork, getDocFromServer, setDoc } from 'firebase/firestore';
import type { Firestore as AdminFirestore } from 'firebase-admin/firestore';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchSettings, type SettingsSession } from '../sunny/src/shared/providers/settingsSession';

const projectId = 'demo-sunny-settings';
const uid = 'configured-user';
const other = 'different-user';
const admin = 'settings-operator';
const paper = { label: 'Carta', icon: '💳', color: '#ccc' };
const settings = {
  cashReserve: 1500, theme: 'dark', enableBudget: false, customLegacy: { keep: true },
  accounts: [
    { ...paper, id: 'bank', initialBalance: 700 },
    { ...paper, id: 'spare', label: 'Conto secondario' },
  ],
  categories: [
    { ...paper, id: 'food', kind: 'expense', label: 'Spesa', subcategories: [{ id: 'veg', label: 'Verdure' }] },
    { ...paper, id: 'fund', kind: 'investment', currentValue: 520, lastValueUpdate: '2026-07-01', archived: true },
  ],
};

let env: RulesTestEnvironment;
let db: AdminFirestore;
let handle: typeof import('../functions/src/settings').handleSettingsRequest;

const settingsDoc = (user = uid) => db.doc('users/' + user + '/meta/settings');
const versionDocs = (user = uid) => db.collection('users/' + user + '/settingsVersions');
const call = (user: string, data: Record<string, unknown>, claims = {}) => handle({
  auth: { uid: user, token: claims as never, rawToken: 'provided-by-callable-runtime' }, data: { sessionUid: user, ...data },
});
const edit = (changes: unknown[], revision: number) => call(uid, { action: 'edit', changes, expectedRevision: revision });
const seed = () => settingsDoc().set(settings);
const read = () => settingsDoc().get();
const cleanups: (() => void)[] = [];

beforeAll(async () => {
  if (!/^(localhost|127\.0\.0\.1):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '')) {
    throw Error('Settings tests require the local Firestore emulator.');
  }
  // The CLI's FIREBASE_CONFIG takes precedence over GCLOUD_PROJECT in the
  // Admin SDK. Keep it on the same isolated project as the browser SDK.
  vi.stubEnv('FIREBASE_CONFIG', JSON.stringify({ projectId }));
  vi.stubEnv('GCLOUD_PROJECT', projectId);
  ({ db } = await import('../functions/src/shared'));
  ({ handleSettingsRequest: handle } = await import('../functions/src/settings'));
  env = await initializeTestEnvironment({
    projectId, firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') },
  });
});
beforeEach(() => env.clearFirestore());
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  try {
    await env?.cleanup();
  } finally {
    vi.unstubAllEnvs();
  }
});

function listen(user: string, options: {
  db?: ReturnType<ReturnType<RulesTestEnvironment['authenticatedContext']>['firestore']>;
  isActive?: () => boolean;
  initialize?: () => Promise<unknown>;
} = {}) {
  const states: SettingsSession[] = [];
  const initialize = vi.fn(options.initialize ?? (() => call(user, { action: 'initialize' })));
  const stop = watchSettings(options.db ?? env.authenticatedContext(user).firestore(), user, initialize,
    options.isActive ?? (() => true), state => states.push(state));
  cleanups.push(stop);
  return { states, initialize, stop, latest: () => states.at(-1) };
}

const until = (assert: () => void) => vi.waitFor(assert, { timeout: 8000, interval: 25 });

describe('accesso e sincronizzazione delle impostazioni — Firestore Emulator', () => {
  it('login/logout ripetuti e doppia sottoscrizione non scrivono configurazioni esistenti', async () => {
    await seed();
    const before = await read();
    for (let n = 0; n < 3; n++) {
      const session = listen(uid);
      const duplicate = listen(uid);
      await until(() => expect(session.latest()?.status).toBe('ready'));
      await until(() => expect(duplicate.latest()?.status).toBe('ready'));
      expect(session.latest()).toMatchObject({ data: settings, revision: 0 });
      expect(session.initialize).not.toHaveBeenCalled();
      expect(duplicate.initialize).not.toHaveBeenCalled();
      session.stop();
      duplicate.stop();
    }
    const after = await read();
    expect(after.data()).toEqual(settings);
    expect(after.updateTime?.isEqual(before.updateTime!)).toBe(true);
    expect((await versionDocs().get()).empty).toBe(true);
  }, 20000);

  it('crea i default una sola volta con due nuove sessioni concorrenti', async () => {
    const first = listen(uid);
    const second = listen(uid);
    await until(() => {
      expect(first.latest()?.status).toBe('ready');
      expect(second.latest()?.status).toBe('ready');
    });
    const results = await Promise.all([...first.initialize.mock.results, ...second.initialize.mock.results].map(result => result.value));
    expect(results.filter(result => result.created)).toHaveLength(1);
    expect(first.states.some(state => state.status === 'hydrating') || second.states.some(state => state.status === 'hydrating')).toBe(true);
    expect((await read()).data()).toMatchObject({ settingsRevision: 0, theme: 'system' });
    expect((await versionDocs().get()).empty).toBe(true);
  }, 20000);

  it('una configurazione arrivata fra lettura e inizializzazione vince sui default', async () => {
    const session = listen(uid, { initialize: async () => {
      await seed();
      return call(uid, { action: 'initialize' });
    } });
    await until(() => expect(session.latest()?.status).toBe('ready'));
    expect(await session.initialize.mock.results[0].value).toEqual({ created: false });
    expect((await read()).data()).toEqual(settings);
  });

  it('cache vuota e rete assente durante il caricamento non creano un documento', async () => {
    await seed();
    vi.stubGlobal('navigator', { onLine: false });
    const client = env.authenticatedContext(uid).firestore();
    await disableNetwork(client);
    const session = listen(uid, { db: client });
    await until(() => expect(session.latest()?.status).toBe('offline'));
    expect(session.latest()?.data).toBeUndefined();
    expect(session.initialize).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', { onLine: true });
    await enableNetwork(client);
    await until(() => expect(session.latest()).toMatchObject({ status: 'ready', data: settings }));
  });

  it('riconnette una cache obsoleta al server e rifiuta una revisione offline precedente', async () => {
    await seed();
    const client = env.authenticatedContext(uid).firestore();
    await getDocFromServer(doc(client, 'users', uid, 'meta', 'settings'));
    await disableNetwork(client);
    vi.stubGlobal('navigator', { onLine: false });
    await edit([{ action: 'set', field: 'theme', value: 'system' }], 0);
    const session = listen(uid, { db: client });
    await until(() => expect(session.latest()?.status).toBe('offline'));
    expect(session.latest()?.data).toBeUndefined();
    expect(session.initialize).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', { onLine: true });
    await enableNetwork(client);
    await until(() => expect(session.latest()).toMatchObject({ status: 'ready', revision: 1, data: { theme: 'system' } }));
    await expect(edit([{ action: 'set', field: 'theme', value: 'dark' }], 0)).rejects.toMatchObject({ code: 'aborted' });
  });

  it('rifiuta il salvataggio in coda di una scheda con il vecchio client', async () => {
    await seed();
    const client = env.authenticatedContext(uid).firestore();
    const ref = doc(client, 'users', uid, 'meta', 'settings');
    await getDocFromServer(ref);
    await disableNetwork(client);
    const queued = setDoc(ref, { theme: 'dark', accounts: [{ id: 'legacy-default' }] }, { merge: true });
    const check = expect(queued).rejects.toMatchObject({ code: 'permission-denied' });
    await edit([{ action: 'set', field: 'theme', value: 'light' }], 0);
    await enableNetwork(client);
    await check;
    expect((await read()).data()).toMatchObject({ ...settings, settingsRevision: 1, theme: 'light' });
    expect((await versionDocs().get()).size).toBe(1);
  });

  it('un errore di autorizzazione non viene interpretato come documento assente', async () => {
    const session = listen(uid, { db: env.authenticatedContext(other).firestore() });
    await until(() => expect(session.latest()?.status).toBe('error'));
    expect(session.latest()?.data).toBeUndefined();
    expect(session.initialize).not.toHaveBeenCalled();
    expect((await read()).exists).toBe(false);
  });

  it('cambio account scarta gli snapshot della sessione precedente', async () => {
    await seed();
    await settingsDoc(other).set({ theme: 'light', accounts: [{ id: 'other-bank' }] });
    let signedIn = uid;
    const former = listen(uid, { isActive: () => signedIn === uid });
    await until(() => expect(former.latest()?.status).toBe('ready'));
    signedIn = other;
    const changed = listen(other, { isActive: () => signedIn === other });
    await edit([{ action: 'set', field: 'theme', value: 'system' }], 0);
    await until(() => expect(changed.latest()?.status).toBe('ready'));
    expect(former.latest()?.data?.theme).toBe('dark');
    expect(changed.latest()?.data).toEqual({ theme: 'light', accounts: [{ id: 'other-bank' }] });
    await expect(call(other, { sessionUid: uid, action: 'initialize' })).rejects.toMatchObject({ code: 'permission-denied' });
  });
});

describe('revisioni, modifiche e ripristino — Firestore Emulator', () => {
  it('sceglie un solo vincitore per due dispositivi e conserva le personalizzazioni', async () => {
    await seed();
    const results = await Promise.allSettled([
      edit([{ action: 'edit', field: 'categories', id: 'food', values: { label: 'Alimentari' } }], 0),
      edit([{ action: 'set', field: 'theme', value: 'system' }], 0),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: { code: 'aborted' } });
    const current = (await read()).data()!;
    expect(current).toMatchObject({ settingsRevision: 1, customLegacy: { keep: true } });
    expect(current.categories[0].subcategories).toEqual(settings.categories[0].subcategories);
    expect(current.accounts).toEqual(settings.accounts);
    const audit = (await versionDocs().doc('0').get()).data()!;
    expect(audit).toMatchObject({ uid, actorUid: uid, previousRevision: 0, nextRevision: 1, origin: 'user' });
    expect(audit.changedFields).toHaveLength(1);
    expect(audit.timestamp.toMillis()).toBeGreaterThan(0);
    expect(audit.expiresAt.toMillis() - audit.timestamp.toMillis()).toBeGreaterThan(89 * 86400000);
  }, 20000);

  it('modifica una categoria e riattiva una categoria archiviata senza perdere il controvalore legacy', async () => {
    await seed();
    await edit([{ action: 'edit', field: 'categories', id: 'food', values: { label: 'Alimentari' } }], 0);
    await edit([{ action: 'unarchive', field: 'categories', id: 'fund' }], 1);
    const current = (await read()).data()!;
    expect(current.categories).toEqual([
      { ...settings.categories[0], label: 'Alimentari' },
      { ...settings.categories[1], archived: false },
    ]);
    expect(current.accounts).toEqual(settings.accounts);
    expect(current.customLegacy).toEqual(settings.customLegacy);
  });

  it('materializza le macrocategorie legacy solo quando viene assegnato un ID', async () => {
    await settingsDoc().set({ ...settings, categories: [
      { ...settings.categories[0], macroCategory: ' Casa ' }, settings.categories[1],
    ] });
    await edit([{ action: 'edit', field: 'categories', id: 'food', values: { label: 'Alimentari' } }], 0);
    expect((await read()).data()).not.toHaveProperty('macroCategories');
    await edit([{ action: 'edit', field: 'categories', id: 'food',
      values: { macroCategoryId: 'legacy:casa' }, unset: ['macroCategory'],
    }], 1);
    expect((await read()).data()).toMatchObject({
      categories: [{ ...settings.categories[0], label: 'Alimentari', macroCategoryId: 'legacy:casa' }, settings.categories[1]],
      macroCategories: [{ id: 'legacy:casa', label: 'Casa' }],
    });
    expect((await versionDocs().doc('1').get()).get('changedFields')).toEqual(['categories', 'macroCategories']);
  });

  it('cancella solo il conto richiesto e archivia un conto con movimenti', async () => {
    await seed();
    const tx = db.doc('users/' + uid + '/transactions/existing');
    await tx.set({ type: 'expense', account: 'bank', amount: 25, date: '2026-11-01' });
    await edit([{ action: 'remove', field: 'accounts', id: 'spare' }], 0);
    expect((await read()).data()?.accounts).toEqual([settings.accounts[0]]);
    await edit([{ action: 'remove', field: 'accounts', id: 'bank' }], 1);
    expect((await read()).data()?.accounts).toEqual([{ ...settings.accounts[0], archived: true }]);
    expect((await tx.get()).data()?.amount).toBe(25);
  });

  it('blocca importi invalidi, sostituzioni di array e revisioni obsolete', async () => {
    await seed();
    for (const change of [
      { action: 'set', field: 'accounts', value: [] },
      { action: 'edit', field: 'accounts', id: 'bank', values: { initialBalance: '700' } },
      { action: 'set', field: 'cashReserve', value: -1 },
      { action: 'set', field: 'homeOrder', value: ['x', 'x'] },
    ]) {
      await expect(edit([change], 0)).rejects.toMatchObject({ code: 'invalid-argument' });
    }
    await edit([{ action: 'set', field: 'cashReserve', value: 1500 }], 0);
    expect((await versionDocs().get()).empty).toBe(true);
    await edit([{ action: 'set', field: 'theme', value: 'light' }], 0);
    await expect(edit([{ action: 'remove', field: 'accounts', id: 'bank' }], 0)).rejects.toMatchObject({ code: 'aborted' });
  });

  it('ripristina selettivamente uno storico con autorizzazione e senza scrivere sul patrimonio', async () => {
    await seed();
    const path = 'users/' + uid;
    const transaction = db.doc(path + '/transactions/t1');
    const valuation = db.doc(path + '/legacyInvestmentValues/fund');
    const budget = db.doc(path + '/budgetHistory/2026-11');
    await Promise.all([transaction.set({ amount: 929 }), valuation.set({ currentValue: 880, revision: 2 }), budget.set({ savingsTarget: 310 })]);
    const before = await Promise.all([transaction.get(), valuation.get(), budget.get()]);
    await edit([
      { action: 'set', field: 'theme', value: 'light' },
      { action: 'set', field: 'enableBudget', value: true },
      { action: 'edit', field: 'accounts', id: 'bank', values: { label: 'Nuovo nome', initialBalance: 1400 } },
      { action: 'remove', field: 'accounts', id: 'spare' },
    ], 0);
    const restore = { action: 'restore', uid, revision: 0, expectedRevision: 1, fields: ['theme', 'accounts'] };
    await expect(call(uid, restore)).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(call(admin, { ...restore, expectedRevision: 0 }, { settingsAdmin: true })).rejects.toMatchObject({ code: 'aborted' });
    expect(await call(admin, restore, { settingsAdmin: true })).toEqual({ revision: 2 });
    expect((await read()).data()).toMatchObject({
      accounts: [{ ...settings.accounts[0], initialBalance: 1400 }, settings.accounts[1]],
      theme: 'dark', enableBudget: true, settingsRevision: 2,
    });
    const after = await Promise.all([transaction.get(), valuation.get(), budget.get()]);
    expect(after.every((snap, i) => snap.updateTime?.isEqual(before[i].updateTime!))).toBe(true);
    const history = await call(admin, { action: 'history', uid }, { settingsAdmin: true });
    expect(history).toMatchObject({ currentRevision: 2, versions: [
      { previousRevision: 1, nextRevision: 2, origin: 'admin-restore', changedFields: ['theme', 'accounts'] },
      { previousRevision: 0, nextRevision: 1, origin: 'user' },
    ] });
    expect(JSON.stringify(history)).not.toContain('initialBalance');
    await versionDocs().doc('0').update({ expiresAt: new Date(0) });
    await expect(call(admin, { ...restore, expectedRevision: 2 }, { settingsAdmin: true })).rejects.toMatchObject({ code: 'not-found' });
  }, 20000);

  it('una cancellazione in corso impedisce la ricreazione da una vecchia sessione', async () => {
    await db.collection('settingsDeletionMarkers').doc(uid).set({ expiresAt: new Date(Date.now() + 60000) });
    await expect(call(uid, { action: 'initialize' })).rejects.toMatchObject({ code: 'permission-denied' });
    expect((await read()).exists).toBe(false);
  });

  it('registra una preferenza di notifica senza toccare token o scelte legacy', async () => {
    await seed();
    const push = db.doc('users/' + uid + '/meta/push');
    const legacy = { reminders: { monthly: false }, tokens: { example: true } };
    await push.set(legacy);
    await edit([{ action: 'reminder', field: 'encouragement', value: true }], 0);
    expect((await read()).data()?.reminders).toEqual({ encouragement: true });
    expect((await push.get()).data()).toEqual(legacy);
    expect((await versionDocs().doc('0').get()).get('changedFields')).toEqual(['reminders']);
  });
});
