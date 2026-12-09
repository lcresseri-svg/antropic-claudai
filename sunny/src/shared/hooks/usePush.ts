import { useCallback, useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { User } from 'firebase/auth';
import { useSettings } from '../providers/settings';
import { db } from '../../lib/firebase';
import {
  pushSupported, enablePush, disablePush, hasLocalToken, listenForeground,
  sendTestNotification, getDiagnostics, EnableResult, PushDiagnostics,
} from '../push';

export interface ReminderPrefs {
  logExpenses: boolean;       // midday + evening "log your expenses" nudges
  recurring: boolean;         // a recurring entry was auto-recorded today
  monthly: boolean;           // start-of-month summary of the previous month
  upcomingPayments: boolean;  // pagamenti programmati/ricorrenti il giorno prima
  inactivityReminder: boolean; // nessun movimento da 5+ giorni
  encouragement: boolean;     // ~ogni 48h un insight positivo (opt-in, default OFF)
}

// Encouragement defaults OFF — like the AI suggestions, it's opt-in.
const DEFAULT_PREFS: ReminderPrefs = { logExpenses: true, recurring: true, monthly: true, upcomingPayments: true, inactivityReminder: true, encouragement: false };

export function usePush(user: User | null) {
  const [supported, setSupported] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const { reminders: settingsReminders, saveReminder } = useSettings();
  const [legacy, setLegacy] = useState<{ uid: string; prefs: Partial<ReminderPrefs> }>();
  const reminders = { ...DEFAULT_PREFS, ...(legacy?.uid === user?.uid ? legacy?.prefs : {}), ...settingsReminders };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { pushSupported().then(setSupported); }, []);

  useEffect(() => {
    setEnabled(
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted' &&
      hasLocalToken(),
    );
  // uid, not user object — avoids spurious resets on token refresh.
  }, [user?.uid]);

  // Reminder preferences live in Firestore so they apply server-side.
  useEffect(() => {
    if (!user) return;
    let active = true;
    const stop = onSnapshot(doc(db, 'users', user.uid, 'meta', 'push'), { includeMetadataChanges: true }, snap => {
      if (!active || snap.metadata.fromCache || snap.metadata.hasPendingWrites) return;
      setLegacy({ uid: user.uid, prefs: snap.data()?.reminders as Partial<ReminderPrefs> ?? {} });
    }, () => { if (active) setError('Preferenze delle notifiche non disponibili.'); });
    return () => { active = false; stop(); };
  // uid, not user object — avoids listener recreation on every token refresh.
  }, [user?.uid]);

  // Foreground notifications while the app is open.
  useEffect(() => {
    if (!enabled || !supported) return;
    return listenForeground();
  }, [enabled, supported]);

  const enable = useCallback(async (): Promise<EnableResult> => {
    if (!user) return { ok: false, reason: 'error' };
    setBusy(true); setError(null);
    const res = await enablePush(user);
    setBusy(false);
    if (res.ok) setEnabled(true);
    else setError(res.reason);
    return res;
  }, [user]);

  const disable = useCallback(async () => {
    if (!user) return;
    setBusy(true);
    await disablePush(user);
    setEnabled(false);
    setBusy(false);
  }, [user]);

  const setReminder = (key: keyof ReminderPrefs, value: boolean) => {
    if (!user || legacy?.uid !== user.uid) {
      setError('Attendi il caricamento delle preferenze delle notifiche.');
      return;
    }
    setError(null);
    saveReminder(key, value);
  };

  const test = useCallback(async (): Promise<{ ok: boolean; reason?: string; tokens?: number }> => {
    if (!user) return { ok: false, reason: 'error' };
    return sendTestNotification(user);
  }, [user]);

  const diagnose = useCallback((): Promise<PushDiagnostics> => getDiagnostics(), []);

  return { supported, enabled, reminders, busy, error, enable, disable, setReminder, test, diagnose };
}
