import { useEffect, useMemo, useState } from 'react';
import { WRAPPED_2026_LAUNCH_ENABLED, WRAPPED_LAUNCH_AT, WRAPPED_LAUNCH_YEAR } from '../../../../functions/src/domain/wrappedRelease';
import { Transaction } from '../../types';
import { useSettings } from '../../shared/providers/settings';
import { ArcLogo } from '../../shared/components/ArcLogo';
import { wrappedSeasonYear } from './wrappedWindow';
import { buildYearWrapped } from './yearWrapped';
import { markEntryDismissed, shouldShowWrappedEntry } from './wrappedStorage';
import { todayRomeISO } from '../../shared/romeDate';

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
    <aside aria-label="Sunny Wrapped" data-liquid-preserve className="accent-card shrink-0 rounded-[18px] shadow-elev-1 p-3.5 mx-4 md:mx-8 my-2 animate-rise-in">
      <div className="flex items-center gap-3">
        <span className="w-9 h-9 rounded-xl flex items-center justify-center text-gold flex-none"
          style={{ background: 'rgba(var(--c-gold) / 0.14)' }}><ArcLogo size={19} /></span>
        <div className="min-w-0 flex-1">
          <p className="label-caps text-gold">Sunny Wrapped</p>
          <h2 className="text-[17px] font-bold text-primary leading-snug mt-0.5">È pronto il tuo Wrapped</h2>
        </div>
        <button type="button" onClick={dismiss} aria-label="Più tardi"
          className="w-11 h-11 flex-none rounded-full text-secondary text-[22px]">×</button>
      </div>
      <button type="button" onClick={() => onOpen(year)}
        className="cta-gold-fill min-h-[44px] mt-2.5 rounded-xl px-4 py-2 text-[13.5px] font-semibold active:opacity-90 transition-opacity">
        Guarda il tuo {year}
      </button>
    </aside>
  );
}
