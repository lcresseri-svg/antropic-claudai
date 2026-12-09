import { useState, useEffect } from 'react';
import {
  User, onAuthStateChanged, signInWithPopup, signOut,
  deleteUser, reauthenticateWithPopup,
} from 'firebase/auth';
import { auth, googleProvider } from '../../lib/firebase';

function friendlyError(code: string): string {
  if (code.includes('popup-blocked') || code.includes('operation-not-supported') || code.includes('popup-closed-by-user')) {
    return 'I popup sono bloccati. In Safari vai su Impostazioni → Safari → attiva "Blocco popup" OFF, poi riprova.';
  }
  if (code.includes('cancelled-popup')) return '';
  if (code.includes('popup-closed')) return '';
  if (code.includes('network')) return 'Connessione assente. Riprova.';
  if (code.includes('operation-not-allowed')) return 'Accesso Google non attivo nel progetto Firebase.';
  if (code.includes('unauthorized-domain')) return 'Dominio non autorizzato in Firebase Auth.';
  return 'Accesso non riuscito. Riprova.';
}

export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return onAuthStateChanged(auth, u => {
      setSession(id => id + 1);
      setUser(u);
      setLoading(false);
    });
  }, []);

  const signIn = async () => {
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (e) {
      const code = e instanceof Error ? (e as { code?: string }).code ?? e.message : '';
      const msg = friendlyError(code);
      if (msg) setError(msg);
    }
  };

  const logOut = () => signOut(auth);

  /**
   * Auth deletion triggers the server-side data purge. Firebase requires
   * recent authentication before removing the user.
   */
  const deleteAccount = async () => {
    const u = auth.currentUser;
    if (!u) return;
    try {
      await deleteUser(u);
    } catch (e) {
      const code = (e as { code?: string }).code ?? '';
      if (code === 'auth/requires-recent-login') {
        await reauthenticateWithPopup(u, googleProvider);
        await deleteUser(u);
      } else {
        throw e;
      }
    }
  };

  return { user, loading, session, error, signIn, logOut, deleteAccount };
}
