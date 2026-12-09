import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { onCall, HttpsError, CallableRequest } from 'firebase-functions/v2/https';
import { settingsDeletionMarker } from './deletion';
import { db, todayRomeISO } from './shared';
import { creditCardPolicyForMonth, type CreditCardAccount } from './domain/creditCards';
import { changeSettings, newSettings, restoreFields, restoreSettingsPatch, revisionOf } from './domain/settingsChanges';

const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const settingsRef = (uid: string) => db.doc('users/' + uid + '/meta/settings');
const versions = (uid: string) => db.collection('users/' + uid + '/settingsVersions');
const validRevision = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const validUid = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 128
  && !value.includes('/') && value !== '.' && value !== '..' && !/^__.*__$/.test(value);
const requireRevision = (actual: number, expected: unknown) => {
  if (!validRevision(expected)) throw new HttpsError('invalid-argument', 'Revisione attesa non valida.');
  if (expected !== actual) throw new HttpsError('aborted', 'Le impostazioni sono cambiate su un altro dispositivo. Riapri la modifica e riprova.');
};

export async function initializeSettings(uid: string): Promise<{ created: boolean }> {
  return db.runTransaction(async tx => {
    const ref = settingsRef(uid);
    if ((await tx.get(ref)).exists) return { created: false };
    if ((await tx.get(settingsDeletionMarker(uid))).exists) throw new HttpsError('permission-denied', 'Account eliminato.');
    tx.create(ref, { ...newSettings, settingsRevision: 0, settingsCreatedAt: FieldValue.serverTimestamp() });
    return { created: true };
  });
}

async function commitSettings(uid: string, actorUid: string, kind: 'edit' | 'restore', request: Record<string, unknown>) {
  return db.runTransaction(async tx => {
    const ref = settingsRef(uid);
    const [existing, deletion] = await tx.getAll(ref, settingsDeletionMarker(uid));
    if (deletion.exists) throw new HttpsError('permission-denied', 'Account eliminato.');
    const current = existing.data();
    if (!current) throw new HttpsError('failed-precondition', 'Impostazioni non inizializzate.');
    const revision = revisionOf(current);
    requireRevision(revision, request.expectedRevision);

    let restoredFrom: number | undefined;
    let patch: Record<string, unknown>;
    if (kind === 'restore') {
      if (!validRevision(request.revision) || (request.revision as number) >= revision) {
        throw new HttpsError('invalid-argument', 'Revisione da ripristinare non valida.');
      }
      restoredFrom = request.revision as number;
      const snapshot = (await tx.get(versions(uid).doc(String(restoredFrom)))).data();
      if (!snapshot || snapshot.expiresAt.toMillis() <= Date.now()) {
        throw new HttpsError('not-found', 'Versione non disponibile.');
      }
      patch = restoreSettingsPatch(current, snapshot.snapshot, request.fields);
    } else {
      patch = changeSettings(current, request.changes);
      const operations = request.changes as Record<string, unknown>[];
      const ledger = ref.parent.parent!.collection('transactions');
      const accounts = (Array.isArray(current.accounts) ? current.accounts : []) as CreditCardAccount[];
      const month = todayRomeISO().slice(0, 7);
      const effectiveOperations = await Promise.all(operations.map(async op => {
        if (op.field === 'accounts' && (op.action === 'remove' || op.action === 'archive')) {
          const dependencies = accounts.some(card => card.id !== op.id && card.creditCardPolicies?.some(policy =>
            policy.enabled && policy.paymentAccountId === op.id
            && (policy.fromMonth > month || creditCardPolicyForMonth(card, month) === policy)));
          if (dependencies) throw new HttpsError('failed-precondition', 'Il conto è collegato a una carta di credito.');
          if (op.action === 'remove') {
            const references = await Promise.all(['account', 'toAccount'].map(field => tx.get(ledger.where(field, '==', op.id).limit(1))));
            if (references.some(query => !query.empty)) return { ...op, action: 'archive' };
          }
        }
        if (op.field === 'categories' && op.action === 'remove') {
          const references = await tx.get(ledger.where('category', '==', op.id).limit(1));
          if (!references.empty) return { ...op, action: 'archive' };
        }
        return op;
      }));
      if (effectiveOperations.some((op, index) => op !== operations[index])) patch = changeSettings(current, effectiveOperations);
      if (Array.isArray(patch.categories) && Array.isArray(current.categories)) {
        const updated = patch.categories as { id: string; kind: string }[];
        const toCheck = current.categories.filter(c => c?.kind === 'investment' && typeof c.id === 'string'
          && c.id && !c.id.includes('/') && c.id !== '.' && c.id !== '..'
          && !updated.some(next => next?.id === c.id && next.kind === 'investment'));
        if (toCheck.length) {
          const positions = await tx.getAll(...toCheck.map(c => ref.parent.parent!.collection('investmentPositions').doc(c.id)));
          if (positions.some(p => p.exists)) {
            throw new HttpsError('failed-precondition', 'Archivia la posizione collegata invece di eliminarla.');
          }
        }
      }
    }

    const changedFields = Object.keys(patch);
    if (!changedFields.length) return { revision };
    const next = revision + 1;
    const origin = kind === 'restore' ? 'admin-restore'
      : Array.isArray(request.changes) && request.changes.every(op => op.action === 'addIfMissing' && op.field === 'applePayCardMappings')
        ? 'apple-pay-confirmation' : 'user';
    const snapshot = Object.fromEntries(restoreFields.filter(field => Object.prototype.hasOwnProperty.call(current, field)).map(field => [field, current[field]]));
    tx.create(versions(uid).doc(String(revision)), {
      uid, actorUid, previousRevision: revision, nextRevision: next, changedFields,
      origin,
      ...(restoredFrom === undefined ? {} : { restoredFrom }),
      timestamp: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + RETENTION_MS),
      snapshot,
    });
    const updates = Object.fromEntries(Object.entries(patch).map(([field, value]) => [field, value === undefined ? FieldValue.delete() : value]));
    tx.update(ref, { ...updates, settingsRevision: next, settingsLastOrigin: origin });
    return { revision: next };
  });
}

export async function handleSettingsRequest(request: Pick<CallableRequest, 'auth' | 'data'>) {
  const { auth, data } = request;
  if (!auth) throw new HttpsError('unauthenticated', 'Accesso richiesto.');
  if (!data || typeof data !== 'object' || data.sessionUid !== auth.uid) {
    throw new HttpsError('permission-denied', 'La sessione è cambiata.');
  }
  switch (data.action) {
    case 'initialize':
      return initializeSettings(auth.uid);
    case 'edit':
      return commitSettings(auth.uid, auth.uid, 'edit', data);
    case 'history':
    case 'restore': {
      if (auth.token.settingsAdmin !== true) throw new HttpsError('permission-denied', 'Autorizzazione al ripristino richiesta.');
      if (!validUid(data.uid)) throw new HttpsError('invalid-argument', 'UID non valido.');
      if (data.action === 'restore') return commitSettings(data.uid, auth.uid, 'restore', data);
      const ref = versions(data.uid);
      let query = ref.orderBy('previousRevision', 'desc').select('timestamp', 'expiresAt', 'previousRevision',
        'nextRevision', 'origin', 'changedFields').limit(50);
      if (data.before !== undefined) {
        if (!validRevision(data.before)) throw new HttpsError('invalid-argument', 'Cursore non valido.');
        query = query.startAfter(data.before);
      }
      const [history, current] = await db.runTransaction(tx => Promise.all([
        tx.get(query), tx.get(settingsRef(data.uid)),
      ]), { readOnly: true });
      const last = history.docs[history.docs.length - 1];
      return {
        currentRevision: current.exists ? revisionOf(current.data()!) : null,
        versions: history.docs.filter(s => s.get('expiresAt').toMillis() > Date.now()).map(s => ({
          ...s.data(), timestamp: s.get('timestamp').toDate().toISOString(), expiresAt: s.get('expiresAt').toDate().toISOString(),
        })),
        nextBefore: history.size === 50 ? last.get('previousRevision') as number : null,
      };
    }
    default:
      throw new HttpsError('invalid-argument', 'Azione sconosciuta.');
  }
}

export const manageSettings = onCall({
  region: 'europe-west1',
  enforceAppCheck: process.env.APPCHECK_ENFORCE === 'true',
}, async request => {
  if (request.auth) {
    try {
      await getAuth().verifyIdToken(request.auth.rawToken, true);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'auth/user-not-found' || code === 'auth/user-disabled' || code === 'auth/id-token-revoked'
        || code === 'auth/id-token-expired' || code === 'auth/argument-error') {
        throw new HttpsError('unauthenticated', 'Accedi di nuovo per continuare.');
      }
      throw new HttpsError('unavailable', 'Autenticazione non disponibile. Riprova.');
    }
  }
  return handleSettingsRequest(request);
});
