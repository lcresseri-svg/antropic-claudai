import { useEffect, useState } from 'react';
import { collection, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { shiftMonthsISO } from '../dashboard/wealthAnalytics';
import { isHistoryDate } from './portfolioHistory';
import type { WealthSnapshot } from '../wealth/wealthSnapshotCore';

export function usePortfolioValuations(uid: string | undefined, today: string) {
  const [history, setHistory] = useState<{ uid: string; snapshots: WealthSnapshot[] }>();
  useEffect(() => {
    if (!uid) return;
    const source = query(collection(db, 'users', uid, 'wealthSnapshots'),
      where('dateKey', '>=', shiftMonthsISO(today, -12)), orderBy('dateKey'));
    return onSnapshot(source, result => {
      const snapshots: WealthSnapshot[] = [];
      result.forEach(document => {
        const snapshot = document.data() as WealthSnapshot;
        if (snapshot.source === 'live' && isHistoryDate(snapshot.dateKey) && snapshot.dateKey < today
            && snapshot.investmentValues && Array.isArray(snapshot.staleValues)) snapshots.push(snapshot);
      });
      setHistory({ uid, snapshots });
    }, () => setHistory({ uid, snapshots: [] }));
  }, [uid, today]);
  return history?.uid === uid ? history?.snapshots ?? [] : [];
}
