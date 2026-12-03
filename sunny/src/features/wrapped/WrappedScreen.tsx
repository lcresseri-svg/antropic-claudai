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
import { buildYearWrapped, type WrappedStoryId, type YearWrapped } from './yearWrapped';
import { buildWrappedJourney } from './wrappedJourney';
import { buildWrappedQuiz, type WrappedQuizQuestion } from './wrappedQuiz';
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
  const quizzes = useMemo(() => steps.map(id => id === 'cover' ? null : buildWrappedQuiz(id, w)), [steps, w]);
  const [position, setPosition] = useState('cover');
  const [goalOpen, setGoalOpen] = useState(false);
  const [replayCount, setReplayCount] = useState(0);
  const hasData = steps.length > 0;
  const summaryReached = hasData && position === 'summary';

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
    let current = 'cover';
    for (const child of feed.children) {
      const panel = child as HTMLElement;
      if (panel.offsetTop > middle) break;
      current = panel.dataset.wrappedPanel ?? current;
    }
    setPosition(current);
  };

  const replay = () => {
    feedRef.current?.focus({ preventScroll: true });
    feedRef.current?.scrollTo({ top: 0 });
    setPosition('cover');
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
        <div className="wrapped-feed-layout" data-wrapped-cover={position === 'cover' ? '' : undefined}>
          <header className="wrapped-feed-header">
            <WrappedBrand />
            <CloseButton onClick={close} />
          </header>
          <div ref={feedRef} data-wrapped-feed tabIndex={0} role="region" aria-label="Capitoli del tuo anno"
            className="wrapped-feed" onScroll={onScroll}>
            {steps.map((id, index) => id === 'cover' ? (
              <section key={id} data-wrapped-panel={id} data-wrapped-chapter={id} data-wrapped-story={id}
                aria-current={position === id ? 'true' : undefined} className="wrapped-feed-panel">
                <div className="wrapped-feed-frame"><WrappedStoryBody id={id} w={w} /></div>
                <p className="wrapped-feed-hint">Scorri per continuare <span aria-hidden="true">↓</span></p>
              </section>
            ) : (
              <WrappedChapter key={`${year}-${id}-${replayCount}-${quizzes[index]?.correct ?? ''}`}
                id={id} quiz={quizzes[index]} w={w} position={position} />
            ))}
            <section data-wrapped-summary data-wrapped-panel="summary" aria-current={summaryReached ? 'true' : undefined}
              className="wrapped-feed-panel">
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

function WrappedChapter({ id, quiz, w, position }: {
  id: Exclude<WrappedStoryId, 'cover'>;
  quiz: WrappedQuizQuestion | null;
  w: YearWrapped;
  position: string;
}) {
  const [choice, setChoice] = useState<string>();
  const [checking, setChecking] = useState(false);
  const questionId = `${id}-question`;

  useEffect(() => {
    if (!checking) return;
    const timer = window.setTimeout(() => setChecking(false), 1200);
    return () => window.clearTimeout(timer);
  }, [checking]);

  function choose(option: string) {
    if (choice !== undefined) return;
    setChoice(option);
    setChecking(!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  return (
    <>
      <section data-wrapped-panel={questionId} data-wrapped-chapter={id} data-wrapped-question={id}
        aria-current={position === questionId ? 'true' : undefined} className="wrapped-feed-panel">
        <span className="wrapped-chapter-art" aria-hidden="true" />
        <div className="wrapped-feed-frame">
          <WrappedQuiz id={id} quiz={quiz} choice={choice} checking={checking} onChoose={choose} />
        </div>
      </section>
      <section data-wrapped-panel={id} data-wrapped-chapter={id} data-wrapped-story={id}
        aria-current={position === id ? 'true' : undefined} className="wrapped-feed-panel">
        <span className="wrapped-chapter-art" aria-hidden="true" />
        <div className="wrapped-feed-frame">
          {checking ? (
            <p className="wrapped-answer-wait" role="status">Un attimo…</p>
          ) : (
            <div className="wrapped-answer"><WrappedStoryBody id={id} w={w} /></div>
          )}
        </div>
      </section>
    </>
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
