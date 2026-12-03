import { useEffect, useMemo, useState } from 'react';
import { WRAPPED_2026_LAUNCH_ENABLED, WRAPPED_LAUNCH_AT, WRAPPED_LAUNCH_YEAR } from '../../../../functions/src/domain/wrappedRelease';
import { Transaction } from '../../types';
import { useSettings } from '../../shared/providers/settings';
import { ArcLogo } from '../../shared/components/ArcLogo';
import { wrappedSeasonYear } from './wrappedWindow';
import { buildYearWrapped } from './yearWrapped';
import { markEntryDismissed, shouldShowWrappedEntry } from './wrappedStorage';
import { todayRomeISO } from '../../shared/romeDate';
import './wrappedEntryCard.css';

interface Props {
  transactions: Transaction[];
  projected: Transaction[];
  userId: string;
  onOpen: (year: number) => void;
}

export function WrappedEntryCard({ transactions, projected, userId, onOpen }: Props) {
  const { getCat, getAcc, macroCategories } = useSettings();
  const [dismissedYear, setDismissedYear] = useState<number>();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const refresh = () => setNow(new Date());
    const interval = window.setInterval(refresh, 30_000);
    const untilLaunch = WRAPPED_LAUNCH_AT - Date.now();
    const launchTimer = WRAPPED_2026_LAUNCH_ENABLED && untilLaunch > 0 && untilLaunch <= 2_147_483_647
      ? window.setTimeout(refresh, untilLaunch) : undefined;
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(launchTimer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  const todayISO = todayRomeISO(now);
  const year = wrappedSeasonYear(now);
  const visible = year !== null && dismissedYear !== year && shouldShowWrappedEntry(userId, year);

  const w = useMemo(
    () => (visible && year !== null && year !== WRAPPED_LAUNCH_YEAR
      ? buildYearWrapped({ transactions, projected, getCat, getAcc, macroCategories, year, todayISO })
      : null),
    [visible, year, transactions, projected, getCat, getAcc, macroCategories, todayISO],
  );

  if (!visible || year === null || (year !== WRAPPED_LAUNCH_YEAR && !w?.hasEnough)) return null;

  const dismiss = () => {
    markEntryDismissed(userId, year);
    setDismissedYear(year);
  };

  return (
    <aside aria-label="Sunny Wrapped" data-liquid-preserve className="wrapped-entry mx-4 md:mx-8 my-2">
      <button className="wrapped-entry-open" type="button" onClick={() => onOpen(year)}
        aria-label={`Apri Sunny Wrapped ${year}`}>
        <span className="wrapped-entry-icon"><ArcLogo size={23} /></span>
        <span className="wrapped-entry-copy">
          <span className="wrapped-entry-kicker">Sunny Wrapped {year}</span>
          <strong>Il tuo anno in Sunny è qui.</strong>
        </span>
        <span className="wrapped-entry-arrow" aria-hidden="true">→</span>
      </button>
      <button className="wrapped-entry-close" type="button" onClick={dismiss} aria-label="Chiudi il banner Wrapped">×</button>
    </aside>
  );
}
