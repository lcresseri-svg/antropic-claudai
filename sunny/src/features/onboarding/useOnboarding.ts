import { useState, useEffect } from 'react';
import {
  doc, onSnapshot, setDoc, collection, getDocsFromServer, query, limit,
} from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { OnboardingData, ONBOARDING_VERSION } from './onboardingTypes';

const FRESH: OnboardingData = {
  completed: false,
  version: ONBOARDING_VERSION,
  currentStep: 0,
  goals: [],
  dataMode: null,
};

export function useOnboarding(uid: string, legacySettings: boolean) {
  const [onboarding, setOnboarding] = useState<OnboardingData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const ref = doc(db, 'users', uid, 'meta', 'onboarding');
    let active = true;
    let read = 0;

    const unsub = onSnapshot(ref, { includeMetadataChanges: true }, async snap => {
      if (!active || snap.metadata.fromCache) return;
      const attempt = ++read;

      if (snap.exists()) {
        setOnboarding(snap.data() as OnboardingData);
        setLoading(false);
        return;
      }

      if (legacySettings) {
        setOnboarding({ ...FRESH, completed: true });
        setLoading(false);
        return;
      }
      try {
        const transactions = await getDocsFromServer(query(collection(db, 'users', uid, 'transactions'), limit(1)));
        if (!active || attempt !== read) return;
        setOnboarding({ ...FRESH, completed: !transactions.empty });
        setLoading(false);
      } catch {
        if (!active || attempt !== read) return;
        setOnboarding({ ...FRESH, completed: true });
        setLoading(false);
      }
    }, () => {
      if (!active) return;
      setOnboarding({ ...FRESH, completed: true });
      setLoading(false);
    });

    return () => {
      active = false;
      unsub();
    };
  }, [uid, legacySettings]);

  const updateOnboarding = (patch: Partial<OnboardingData>) => {
    setDoc(doc(db, 'users', uid, 'meta', 'onboarding'), patch, { merge: true });
  };

  const completeOnboarding = () => {
    updateOnboarding({ completed: true, completedAt: new Date().toISOString() });
  };

  const skipOnboarding = () => {
    setDoc(doc(db, 'users', uid, 'meta', 'onboarding'), {
      completed: true,
      version: ONBOARDING_VERSION,
      currentStep: 0,
      goals: [],
      dataMode: null,
      skippedAt: new Date().toISOString(),
    });
  };

  return { onboarding, loading, updateOnboarding, completeOnboarding, skipOnboarding };
}
