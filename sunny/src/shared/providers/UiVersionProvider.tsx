import { createContext, useContext, useLayoutEffect, useMemo, useState, useId, useSyncExternalStore, type ReactNode, type SetStateAction, type Dispatch } from 'react';
import type { UserLike } from '../featureFlags';
import { canSelectUiVersion, resolveUiVersion, type UiVersion } from '../uiVersionConfig';
import { createNoticeQueue } from '../uiNoticeQueue';

const UiVersionContext = createContext<UiVersion>('2.0');
const UiVersionSwitchContext = createContext<((version: UiVersion) => void) | null>(null);
const preferenceKey = (uid: string) => `sunny:admin-ui-version:${uid}`;
const SessionContext = createContext<Map<string,unknown> | null>(null);
const NoticeContext = createContext<ReturnType<typeof createNoticeQueue> | null>(null);
const noSubscription=()=>()=>{};
const emptySnapshot=()=>null;

/** Apply the selected presentation before paint, including portals. */
export function UiVersionProvider({ user, children }: { user: UserLike | null; children: ReactNode }) {
  const preferenceUid = canSelectUiVersion(user) ? user?.uid : null;
  const stored = useMemo(() => {
    if (!preferenceUid) return null;
    try { return localStorage.getItem(preferenceKey(preferenceUid)); }
    catch { return null; }
  }, [preferenceUid]);
  const [selection, setSelection] = useState<{ uid: string; version: UiVersion }>();
  const preference = selection && selection.uid === preferenceUid ? selection.version : stored;
  const version = resolveUiVersion(user, undefined, preference);
  const selectVersion = preferenceUid ? (next: UiVersion) => {
    setSelection({ uid: preferenceUid, version: next });
    try { localStorage.setItem(preferenceKey(preferenceUid), next); } catch { /* Keep the choice for this session. */ }
  } : null;
  const session = useMemo(() => new Map<string,unknown>(), [user?.uid,version]);
  const notices = useMemo(createNoticeQueue,[user?.uid,version]);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.uiVersion = version;
    return () => { delete root.dataset.uiVersion; };
  }, [version]);
  return <UiVersionContext.Provider value={version}>
    <UiVersionSwitchContext.Provider value={selectVersion}>
      <SessionContext.Provider value={session}>
        <NoticeContext.Provider value={notices}>{children}</NoticeContext.Provider>
      </SessionContext.Provider>
    </UiVersionSwitchContext.Provider>
  </UiVersionContext.Provider>;
}

export const useUiVersion = () => useContext(UiVersionContext);
export const useAdminUiVersionSwitch = () => useContext(UiVersionSwitchContext);

export function useUiNoticeSlot(open:boolean,priority:number) {
  const version=useUiVersion(), queue=useContext(NoticeContext),id=useId();
  useLayoutEffect(()=>version==='3.0'&&open?queue?.enter(id,priority):undefined,[queue,id,version,open,priority]);
  const winner=useSyncExternalStore(queue?.subscribe??noSubscription,queue?.snapshot??emptySnapshot,emptySnapshot);
  return open && (version!=='3.0'||winner===id);
}

export function useUiNoticeBlock(active:boolean) {
  const version=useUiVersion(),queue=useContext(NoticeContext),id=useId();
  useLayoutEffect(()=>version==='3.0'&&active?queue?.enter(id,null):undefined,[queue,id,version,active]);
}

/** Only UI3 remembers display filters between parent/detail routes, in RAM.
 * The keyed authenticated subtree discards it on account switch or logout. */
export function useUiSessionState<T>(key: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const session=useContext(SessionContext);
  const version=useUiVersion();
  const [value,setValue]=useState<T>(() => version==='3.0' && session?.has(key) ? session.get(key) as T : typeof initial==='function' ? (initial as () => T)() : initial);
  useLayoutEffect(() => { if(version==='3.0') session?.set(key,value); },[session,version,key,value]);
  return [value,setValue];
}

/** User-scoped navigation memory; never persisted across account switches. */
export const useUiNavigationMemory = () => useContext(SessionContext);
