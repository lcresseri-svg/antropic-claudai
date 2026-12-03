import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate, Navigate } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { Transaction } from '../../types';
import { useSettings } from '../../shared/providers/settings';
import { useScrollLock } from '../../shared/useScrollLock';
import { todayRomeISO } from '../../shared/romeDate';
import { useUiNoticeBlock } from '../../shared/providers/UiVersionProvider';
import { isAdminUser } from '../../shared/featureFlags';
import { buildWealthHistory } from '../dashboard/wealthAnalytics';
import { canOpenWrapped, isWrappedInSeason, wrappedPeriodEnd } from './wrappedWindow';
import { buildYearWrapped } from './yearWrapped';
import { buildWrappedJourney } from './wrappedJourney';
import { buildWrappedQuiz } from './wrappedQuiz';
import { WrappedQuiz } from './WrappedQuiz';
import { WrappedStoryBody } from './WrappedStories';
import { WrappedSummary } from './WrappedSummary';
import { WrappedGoalScreen, CloseButton } from './WrappedGoalScreen';
import { markWrappedSeen } from './wrappedStorage';
import { ArcLogo } from '../../shared/components/ArcLogo';

interface Props {
  transactions: Transaction[];
  /** Occorrenze proiettate delle serie ricorrenti (già calcolate dall'app). */
  projected: Transaction[];
  user: User;
  onSetSavingsTarget: (month: string, monthly: number) => Promise<unknown>;
}

export function WrappedScreen({ transactions, projected, user, onSetSavingsTarget }: Props) {
  const { year: yearParam = '' } = useParams<{ year: string }>();
  const navigate = useNavigate();
  const { getCat, getAcc, accounts, categories, macroCategories, enableInvestments } = useSettings();

  const year = Number(yearParam);
  const now = new Date();
  const todayISO = todayRomeISO(now);
  const admin = isAdminUser(user);
  const allowed = canOpenWrapped(year, now, { admin });
  useUiNoticeBlock(allowed);

  // `buildWealthHistory` scarta di proposito le righe `projected` (sono di sola
  // vista). Qui il programmato È parte del racconto, quindi le occorrenze
  // proiettate entrano nella serie come movimenti normali: la copia toglie solo
  // il flag e non esce da questo useMemo — nessuna scrittura, nessun effetto
  // altrove.
  const netWorth = useMemo(() => {
    if (!allowed) return [];
    const withPlanned = [
      ...transactions,
      ...projected.map(({ projected: _p, ...rest }) => rest as Transaction),
    ];
    return buildWealthHistory(withPlanned, accounts, categories, 'custom', {
      // La finestra del patrimonio finisce con il periodo raccontato: l'`now`
      // sposta il tetto di getWealthRange, che altrimenti taglierebbe a oggi.
      now: new Date(Date.UTC(year, 11, 31)),
      customStart: `${year}-01-01`,
      customEnd: wrappedPeriodEnd(year, todayISO),
    }).map(p => ({ date: p.date, total: p.total }));
  }, [allowed, transactions, projected, accounts, categories, year, todayISO]);

  const w = useMemo(
    () => buildYearWrapped({ transactions, projected, getCat, getAcc, macroCategories, year, todayISO, netWorth }),
    [transactions, projected, getCat, getAcc, macroCategories, year, todayISO, netWorth],
  );

  const journey = useMemo(() => buildWrappedJourney(w, enableInvestments), [w, enableInvestments]);
  const { steps } = journey;
  const quizzes = useMemo(() => steps.map(({ id }) => buildWrappedQuiz(id, w)), [steps, w]);
  const [position, setPosition] = useState(0);
  const [goalOpen, setGoalOpen] = useState(false);
  const [replayCount, setReplayCount] = useState(0);
  const hasData = steps.length > 0;
  const summaryReached = hasData && position === steps.length;

  const close = useCallback(() => navigate('/', { replace: true }), [navigate]);
  useScrollLock(allowed);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);
  const goalRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [allowed]);

  useLayoutEffect(() => {
    if (goalOpen) {
      if (dialogRef.current) dialogRef.current.scrollTop = 0;
      goalRef.current?.focus({ preventScroll: true });
    } else {
      feedRef.current?.focus({ preventScroll: true });
    }
  }, [allowed, goalOpen, hasData]);

  // Il riepilogo è già nel DOM per lo scroll. Conta come visto solo quando
  // l’utente lo raggiunge nella finestra annuale.
  const inSeason = isWrappedInSeason(now);
  useEffect(() => {
    if (allowed && summaryReached && inSeason) markWrappedSeen(user.uid, year);
  }, [allowed, summaryReached, inSeason, user.uid, year]);

  const onScroll = () => {
    const feed = feedRef.current;
    if (!feed) return;
    const middle = feed.scrollTop + feed.clientHeight / 2;
    let current = 0;
    const panels = feed.children;
    for (let i = 1; i < panels.length; i++) {
      if ((panels[i] as HTMLElement).offsetTop > middle) break;
      current = i;
    }
    setPosition(current);
  };

  const replay = () => {
    feedRef.current?.focus({ preventScroll: true });
    feedRef.current?.scrollTo({ top: 0 });
    setPosition(0);
    // La nuova lettura riparte dalla carta condivisibile con importi nascosti.
    setReplayCount(count => count + 1);
  };

  if (!allowed) return <Navigate to="/" replace />;

  return (
    <dialog ref={dialogRef} aria-label={`Sunny Wrapped ${year}`}
      onCancel={event => { event.preventDefault(); close(); }} className="wrapped-shell">
      {!hasData ? (
        <div className="h-full flex flex-col items-center justify-center px-8 text-center">
          <p className="label-caps text-gold">Sunny Wrapped {w.year}</p>
          <h1 className="text-[28px] font-semibold text-primary mt-3 leading-snug">Anche noi l’abbiamo fatto.</h1>
          <p className="text-[14px] text-secondary mt-2 leading-relaxed">Registra qualche movimento per vedere il tuo {w.year} in Sunny.</p>
          <button type="button" onClick={close} className="cta-gold-fill rounded-2xl px-6 py-3 text-[14px] font-semibold mt-7">
            Torna alla home
          </button>
        </div>
      ) : goalOpen ? (
        <div ref={goalRef} tabIndex={-1} className="mx-auto w-full max-w-[500px] h-full outline-none">
          <WrappedGoalScreen w={w} onClose={close} onSkip={close}
            onSave={monthly => onSetSavingsTarget(`${year + 1}-01`, monthly)} />
        </div>
      ) : (
        <div className="wrapped-feed-layout">
          <header className="wrapped-feed-header">
            <WrappedBrand />
            <CloseButton onClick={close} />
          </header>
          <div ref={feedRef} data-wrapped-feed tabIndex={0} role="region" aria-label="Capitoli del tuo anno"
            className="wrapped-feed" onScroll={onScroll}>
            {steps.map(({ id }, index) => {
              const quiz = quizzes[index];
              const story = <WrappedStoryBody id={id} w={w} headline={journey.headline} durationLabel={journey.durationLabel} />;
              return (
                <section key={id} data-wrapped-story={id} aria-current={position === index ? 'true' : undefined}
                  className={`wrapped-feed-panel ${index === 0 ? 'wrapped-glow-top' : 'wrapped-glow-bottom'}`}>
                  <span className="wrapped-chapter-art" aria-hidden="true" />
                  <div className="wrapped-feed-frame">
                    {quiz ? <WrappedQuiz key={`${replayCount}-${quiz.correct}`} quiz={quiz}>{story}</WrappedQuiz> : story}
                  </div>
                  {index === 0 && <p className="wrapped-feed-hint">Scorri per continuare <span aria-hidden="true">↓</span></p>}
                </section>
              );
            })}
            <section data-wrapped-summary aria-current={summaryReached ? 'true' : undefined}
              className="wrapped-feed-panel wrapped-feed-summary">
              <div className="mx-auto w-full max-w-[500px]">
                <WrappedSummary key={replayCount} w={w} featured={journey.featured} enableInvestments={enableInvestments}
                  onGoal={() => setGoalOpen(true)} onReplay={replay} />
              </div>
            </section>
          </div>
        </div>
      )}
    </dialog>
  );
}

function WrappedBrand() {
  return (
    <div className="flex items-center gap-2.5">
      <ArcLogo size={22} />
      <span className="label-caps text-gold">Sunny Wrapped</span>
    </div>
  );
}
