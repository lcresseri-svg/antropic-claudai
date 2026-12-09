import { doc, onSnapshot, type Firestore } from 'firebase/firestore';
import type { SettingsChange } from '../../../../functions/src/domain/settingsChanges';

export type SettingsStatus = 'unauthenticated' | 'loading' | 'hydrating' | 'ready' | 'offline' | 'error';

export interface SettingsSession {
  status: SettingsStatus;
  data?: Record<string, unknown>;
  revision?: number;
  error?: string;
}

export function settingsError(error: unknown): string {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code).split('/').pop() : '';
  if (code === 'aborted') return 'Le impostazioni sono cambiate su un altro dispositivo. Riapri la modifica e riprova.';
  if (code === 'unavailable' || code === 'deadline-exceeded') return 'Connessione non disponibile. Riprova quando sei online.';
  if (code === 'permission-denied' || code === 'unauthenticated') return 'Accesso alle impostazioni non autorizzato.';
  if (error instanceof Error && code !== 'internal' && code !== 'not-found') return error.message;
  return 'Impostazioni non disponibili. Riprova.';
}

function disconnected(error: unknown) {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code).split('/').pop() : '';
  return code === 'unavailable' || code === 'deadline-exceeded';
}

/** The listener starts with a server-confirmed snapshot. Metadata transitions
 * revoke readiness while offline and re-enable it on server confirmation. */
export function watchSettings(db: Firestore, uid: string, initialize: () => Promise<unknown>,
  activeSession: () => boolean, publish: (state: SettingsSession) => void,
  lastConfirmed: Pick<SettingsSession, 'data' | 'revision'> = {}): () => void {
  let active = true;
  let initializing = false;
  let doneInitializing = false;
  let confirmed = lastConfirmed;
  const current = () => active && activeSession();
  const report = (status: SettingsStatus, error?: string) => {
    if (current()) publish({ ...confirmed, status, error });
  };
  report('loading');
  let timeout = setTimeout(() => {
    if (!confirmed.data) report('offline');
  }, 8000);
  const markOffline = () => report('offline');
  if (typeof window !== 'undefined') window.addEventListener('offline', markOffline);

  const stop = onSnapshot(doc(db, 'users', uid, 'meta', 'settings'), { includeMetadataChanges: true }, snap => {
    if (!current()) return;
    if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) {
      if (confirmed.data || (typeof navigator !== 'undefined' && !navigator.onLine)) report('offline');
      return;
    }
    clearTimeout(timeout);
    if (snap.exists()) {
      const data = snap.data();
      const revision = data.settingsRevision === undefined ? 0 : data.settingsRevision;
      if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0
        || (confirmed.revision !== undefined && revision < confirmed.revision)) {
        report('error', 'Revisione impostazioni non valida.');
        return;
      }
      confirmed = { data, revision };
      report('ready');
      return;
    }
    if (confirmed.data || doneInitializing) {
      report('error', 'Il documento delle impostazioni non è più disponibile.');
      return;
    }
    if (initializing) return;
    initializing = true;
    report('hydrating');
    timeout = setTimeout(() => {
      if (!confirmed.data) report('offline');
    }, 12000);
    void initialize().then(() => { doneInitializing = true; }).catch(error => {
      clearTimeout(timeout);
      if (current() && !confirmed.data) report(disconnected(error) ? 'offline' : 'error', settingsError(error));
    }).finally(() => { initializing = false; });
  }, error => {
    clearTimeout(timeout);
    report(disconnected(error) ? 'offline' : 'error', settingsError(error));
  });

  return () => {
    active = false;
    clearTimeout(timeout);
    if (typeof window !== 'undefined') window.removeEventListener('offline', markOffline);
    stop();
  };
}

export function definitionChange(
  field: 'accounts' | 'categories' | 'macroCategories',
  next: { id: string },
  previous?: { id: string },
): SettingsChange {
  const editable = field === 'accounts'
    ? ['label', 'icon', 'color', 'initialBalance', 'isInvestment', 'excludeFromNetWorth', 'creditCardPolicies']
    : field === 'categories'
      ? ['label', 'icon', 'color', 'kind', 'macroCategory', 'macroCategoryId', 'initialBalance', 'fundType', 'tfrAmount', 'subscriptionDate', 'financedAmount']
      : ['label', 'icon', 'color', 'kind'];
  const old = (previous ?? {}) as Record<string, unknown>;
  const draft = next as Record<string, unknown>;
  const values: Record<string, unknown> = {};
  const unset: string[] = [];
  for (const key of editable) {
    if (JSON.stringify(draft[key]) === JSON.stringify(old[key])) continue;
    if (draft[key] === undefined) unset.push(key);
    else values[key] = draft[key];
  }
  return { action: previous ? 'edit' : 'add', field, id: next.id, values, ...(unset.length ? { unset } : {}) };
}
