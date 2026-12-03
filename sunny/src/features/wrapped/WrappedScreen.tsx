import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { useParams, useNavigate, useLocation, Navigate } from 'react-router-dom';
import type { User } from 'firebase/auth';
import type { Transaction } from '../../types';
import { useSettings } from '../../shared/providers/settings';
import { useScrollLock } from '../../shared/useScrollLock';
import { todayRomeISO } from '../../shared/romeDate';
import { useUiNoticeBlock } from '../../shared/providers/UiVersionProvider';
import { isAdminUser } from '../../shared/featureFlags';
import { buildWealthHistory } from '../dashboard/wealthAnalytics';
import { canOpenWrapped, wrappedPeriodEnd } from './wrappedWindow';
import { buildYearWrapped } from './yearWrapped';
import { buildWrappedJourney } from './wrappedJourney';
import { buildWrappedEditorial } from './wrappedEditorial';
import { WrappedEditorial } from './WrappedEditorial';
import { markWrappedSeen } from './wrappedStorage';

interface Props {
  transactions: Transaction[];
  projected: Transaction[];
  user: User;
  getArchivedGoal: (year: number) => number | undefined;
  onSetSavingsTarget: (month: string, monthly: number) => Promise<unknown>;
}

export function WrappedScreen({ transactions, projected, user, getArchivedGoal, onSetSavingsTarget }: Props) {
  const { year: yearParam = '' } = useParams<{ year: string }>();
  const navigate = useNavigate();
  const fromPlan = useLocation().state?.fromPlan;
  const { getCat, getAcc, accounts, categories, macroCategories, enableInvestments } = useSettings();
  const year = Number(yearParam);
  const now = new Date();
  const todayISO = todayRomeISO(now);
  const allowed = canOpenWrapped(year, now, { admin: isAdminUser(user) });
  useUiNoticeBlock(allowed);
  useScrollLock(allowed);

  const content = useMemo(() => {
    if (!allowed) return null;
    const periodEnd = wrappedPeriodEnd(year, todayISO);
    // Use realized portfolio snapshots in the story. The annual totals and goal
    // still include projections where the existing model declares them.
    const wealth = buildWealthHistory(transactions, accounts, categories, 'custom', {
      now: new Date(`${todayISO}T12:00:00Z`),
      customStart: `${year}-01-01`,
      customEnd: todayISO < periodEnd ? todayISO : periodEnd,
    });
    const w = buildYearWrapped({ transactions, projected, getCat, getAcc, macroCategories, year, todayISO, netWorth: wealth });
    return {
      w, wealth, featured: buildWrappedJourney(w, enableInvestments).featured,
      data: buildWrappedEditorial(w, transactions, todayISO, getCat, getAcc, macroCategories, enableInvestments),
    };
  }, [allowed, transactions, projected, accounts, categories, getCat, getAcc, macroCategories, enableInvestments, year, todayISO]);

  const close = useCallback(() => {
    navigate(fromPlan === '/budget' || fromPlan === '/monthly-plan' ? fromPlan : '/', { replace: true });
  }, [fromPlan, navigate]);
  const onSummary = useCallback(() => {
    markWrappedSeen(user.uid, year);
  }, [user.uid, year]);
  const dialogRef = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [allowed]);
  if (!content) return <Navigate to="/" replace />;
  const { w, data, wealth, featured } = content;
  return (
    <dialog ref={dialogRef} aria-label={`Sunny Wrapped ${year}`} className="wrapped-shell"
      onCancel={event => { if (event.target === event.currentTarget) { event.preventDefault(); close(); } }}>
      {!w.txCount ? (
        <div className="h-full flex flex-col items-center justify-center px-8 text-center">
          <p className="label-caps text-gold">Sunny Wrapped {year}</p>
          <h1 className="text-[28px] font-semibold text-primary mt-3 leading-snug">Il tuo anno in Sunny</h1>
          <p className="text-[14px] text-secondary mt-2 leading-relaxed">Registra qualche movimento per vedere il tuo {year} in Sunny.</p>
          <button type="button" onClick={close} className="cta-gold-fill rounded-2xl px-6 py-3 text-[14px] font-semibold mt-7">Torna alla home</button>
        </div>
      ) : (
        <WrappedEditorial key={year} data={data} w={w} wealth={wealth} name={user.displayName} enableInvestments={enableInvestments}
          featured={featured} previousGoal={getArchivedGoal(year)} nextGoal={getArchivedGoal(year + 1)}
          onSaveGoal={monthly => onSetSavingsTarget(`${year + 1}-01`, monthly)} onSummary={onSummary} onClose={close} />
      )}
    </dialog>
  );
}
