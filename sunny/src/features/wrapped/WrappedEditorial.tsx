import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ArcLogo } from '../../shared/components/ArcLogo';
import { formatCurrency } from '../../utils';
import type { WealthPoint } from '../dashboard/wealthAnalytics';
import { WrappedDial, WrappedReceipt, WrappedReceiptDeck, WrappedTimeline, times, wrappedDate } from './WrappedEditorialControls';
import { WrappedGoalScreen } from './WrappedGoalScreen';
import { WrappedKeepsakeCard } from './WrappedKeepsakeCard';
import { incomeComparisonPeriodText } from './wrappedIncomeCopy';
import type { WrappedEditorialData, WrappedEditorialMonth, WrappedMovement } from './wrappedEditorial';
import type { WrappedStoryId, YearWrapped } from './yearWrapped';
import './wrappedEditorial.css';

const chapters = [
  { id: 'cover', theme: 'sun' },
  { id: 'macro-prompt', theme: 'cream' }, { id: 'macro-answer', theme: 'cream' }, { id: 'macro', theme: 'cream' },
  { id: 'category-prompt', theme: 'honey' }, { id: 'category-answer', theme: 'honey' }, { id: 'category', theme: 'honey' },
  { id: 'first', theme: 'cream' }, { id: 'largest', theme: 'cream' }, { id: 'costs', theme: 'cream' },
  { id: 'expenses', theme: 'honey' }, { id: 'habit', theme: 'honey' }, { id: 'recurring', theme: 'honey' },
  { id: 'income-prompt', theme: 'sage' }, { id: 'income-answer', theme: 'sage' }, { id: 'income', theme: 'sage' }, { id: 'incomeMonths', theme: 'sage' },
  { id: 'investment', theme: 'sage' }, { id: 'worth', theme: 'sage' }, { id: 'summary', theme: 'sun' }, { id: 'goal', theme: 'sun' },
] as const;
type Chapter = typeof chapters[number]['id'];
type Quiz = 'macro' | 'category' | 'income';

type Detail = { title: string; caption?: string; amount?: number; rows?: WrappedMovement[] };
type Ranking = { key: string; label: string; value: string; open: () => void };
const initialAnswers: { first: boolean; habit: boolean; guess: number } & Partial<Record<Quiz, number>> = { first: false, habit: false, guess: 10 };

function ChapterTitle({ label, children }: { label: string; children: ReactNode }) {
  return <><p className="we-kicker">{label}</p><h2 data-heading tabIndex={-1}>{children}</h2></>;
}
function ReelQuestion({ label, question, joke, choices, onChoose }: {
  label: string; question: string; joke: string; choices: string[]; onChoose: (choice: number) => void;
}) {
  return <><ChapterTitle label={label}>{question}</ChapterTitle><p className="we-lede">{joke}</p>
    <div className="we-choices">{choices.map((choice, i) => <button key={i} type="button" className="we-choice"
      onClick={() => onChoose(i)} style={{ '--i': i } as CSSProperties}>
      <span aria-hidden="true">{'ABC'[i]}</span><strong>{choice}</strong><span aria-hidden="true">›</span>
    </button>)}</div>
    <p className="we-swipe">Scorri per la risposta <span aria-hidden="true">↓</span></p>
  </>;
}

function Amount({ value, sign = false }: { value: number; sign?: boolean }) {
  const text = formatCurrency(value, { sign });
  return <p className="we-amount" data-compact={text.length > 12 || undefined}>{text}</p>;
}
function RankList({ items }: { items: Ranking[] }) {
  return <ol className="we-ranks">{items.map((item, i) => <li key={item.key} style={{ '--i': i } as CSSProperties}>
    <button type="button" onClick={item.open}>
      <span className="we-rank-number">{String(i + 1).padStart(2, '0')}</span><span>{item.label}</span><strong>{item.value}</strong><span aria-hidden="true">›</span>
    </button>
  </li>)}</ol>;
}
function DetailSheet({ detail, openMovement, onBack, onClose }: {
  detail: Detail; openMovement: (row: WrappedMovement) => void; onBack?: () => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  useLayoutEffect(() => {
    if (dialog.current) dialog.current.scrollTop = 0;
    title.current?.focus({ preventScroll: true });
  }, [detail]);
  return <dialog ref={dialog} className="we-sheet" aria-label={detail.title} onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}>
    <header><h2 ref={title} tabIndex={-1}>{detail.title}</h2><button className="we-circle" type="button" aria-label="Chiudi dettaglio" onClick={onClose}>×</button></header>
    {onBack && <button className="we-text-button" onClick={onBack} type="button">‹ Indietro</button>}
    {detail.amount !== undefined && <Amount value={detail.amount} />}
    {detail.caption && <p>{detail.caption}</p>}
    {detail.rows && <ul className="we-detail-rows">{detail.rows.map(row => <li key={row.id}>
      <button type="button" onClick={() => openMovement(row)}>
        <span>{row.label}<time dateTime={row.date}>{wrappedDate(row.date)}</time></span><strong>{formatCurrency(row.amount)}</strong><span aria-hidden="true">›</span>
      </button>
    </li>)}</ul>}
  </dialog>;
}

interface Props {
  data: WrappedEditorialData;
  w: YearWrapped;
  wealth: WealthPoint[];
  name?: string | null;
  enableInvestments: boolean;
  featured: WrappedStoryId | null;
  onClose: () => void;
  previousGoal?: number;
  nextGoal?: number;
  onSaveGoal: (monthly: number) => Promise<unknown>;
  onSummary: () => void;
}

export function WrappedEditorial({ data, w, wealth, name, enableInvestments, featured, onClose, previousGoal, nextGoal, onSaveGoal, onSummary }: Props) {
  const [chapter, setChapter] = useState<Chapter>('cover');
  const [cycle, setCycle] = useState(0);
  const [answers, setAnswers] = useState(initialAnswers);
  const [incomeView, setIncomeView] = useState<'ranking' | 'timeline'>('ranking');
  const [detailTrail, setDetailTrail] = useState<Detail[]>([]);
  const viewport = useRef<HTMLDivElement>(null);
  const shell = useRef<HTMLElement>(null);
  const frame = useRef<number>();
  const firstName = name?.trim().split(/\s+/)[0];
  const first = data.expenses[0];
  const largest = data.expenseRanking[0];
  const habit = data.recurring[0];
  const bestIncome = data.incomeRanking[0];
  const from = wealth[0], to = wealth[wealth.length - 1];
  const hasWorth = wealth.length >= 2 && w.realizedCount > 0;
  const hasMacro = data.macroAreas.some(area => area.id !== null);
  const available: Record<Chapter, boolean> = {
    cover: true,
    'macro-prompt': hasMacro && data.macroAreas.length >= 2, 'macro-answer': hasMacro, macro: hasMacro,
    'category-prompt': data.categories.length >= 2, 'category-answer': data.categories.length > 0, category: data.categories.length > 0,
    first: !!first, largest: !!largest && data.expenses.length > 1, costs: data.expenseRanking.length > 1,
    expenses: data.months.some(month => month.expense > 0), habit: !!habit, recurring: !!habit,
    'income-prompt': data.incomeRanking.length >= 2, 'income-answer': !!bestIncome, income: data.incomeTotal > 0, incomeMonths: !!bestIncome,
    investment: !!data.investment, worth: hasWorth, summary: true, goal: true,
  };
  const visible = chapters.filter(item => available[item.id]);
  const active = visible.find(item => item.id === chapter) ?? visible[0];
  const index = visible.indexOf(active);
  const isSummary = active.id === 'summary';

  useEffect(() => { if (isSummary) onSummary(); }, [isSummary, onSummary]);
  useEffect(() => () => { if (frame.current !== undefined) cancelAnimationFrame(frame.current); }, []);
  useLayoutEffect(() => {
    if (!shell.current) return;
    const root = document.documentElement;
    const previousColor = root.style.getPropertyValue('--wrapped-status-color');
    const color = getComputedStyle(shell.current).getPropertyValue('--we-paper').trim();
    const themes = Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'));
    const previousThemes = themes.map(meta => meta.content);
    const fallback = themes.length === 0 ? document.createElement('meta') : null;
    if (fallback) {
      fallback.name = 'theme-color';
      fallback.content = color;
      document.head.append(fallback);
    }
    // Update the original tags in place. The top of every reel uses the same
    // color so the iOS status area also matches when it keeps the initial tint.
    themes.forEach(meta => { meta.content = color; });
    root.style.setProperty('--wrapped-status-color', color);
    return () => {
      fallback?.remove();
      themes.forEach((meta, i) => { meta.content = previousThemes[i]; });
      if (previousColor) root.style.setProperty('--wrapped-status-color', previousColor);
      else root.style.removeProperty('--wrapped-status-color');
    };
  }, []);

  function syncChapter() {
    if (frame.current !== undefined) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = undefined;
      const view = viewport.current;
      if (!view) return;
      const center = view.scrollTop + view.clientHeight / 2;
      for (const panel of Array.from(view.children) as HTMLElement[]) {
        if (center < panel.offsetTop + panel.offsetHeight) {
          setChapter(panel.dataset.wrappedPanel as Chapter);
          break;
        }
      }
    });
  }

  function go(id: Chapter, restart = false) {
    const view = viewport.current;
    const panel = view?.querySelector<HTMLElement>(`[data-wrapped-panel="${id}"]`);
    if (!view || !panel) return;
    panel.querySelector<HTMLElement>('[data-heading]')?.focus({ preventScroll: true });
    view.scrollTo({ top: panel.offsetTop, behavior: restart || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  function open(detail: Detail) { setDetailTrail(trail => [...trail, detail]); }
  function openMovement(row: WrappedMovement) {
    open({ title: row.label, amount: row.amount, caption: [wrappedDate(row.date), row.category, row.account].filter(Boolean).join(' · ') });
  }
  function openCategory(category: typeof data.categories[number]) {
    open({ title: category.label, amount: category.total, caption: 'Spese registrate, dalla più costosa.', rows: data.expenses
      .filter(row => row.categoryId === category.id).sort((a, b) => b.amount - a.amount || a.date.localeCompare(b.date)) });
  }
  function openIncomeMonth(month: WrappedEditorialMonth) {
    open({ title: `Entrate di ${month.label.toLowerCase()}`, amount: month.income, rows: month.incomeRows });
  }
  const choose = (quiz: Quiz, choice: number) => {
    setAnswers(current => ({ ...current, [quiz]: choice }));
    go(`${quiz}-answer`);
  };
  const revealFirst = () => setAnswers(current => ({ ...current, first: true }));
  const revealHabit = () => setAnswers(current => ({ ...current, habit: true }));

  function quizChoices(quiz: Quiz) {
    const labels = quiz === 'macro' ? data.macroAreas.map(area => area.label)
      : quiz === 'category' ? data.categories.map(category => category.label)
      : data.incomeRanking.map(month => month.label);
    return labels.slice(0, 3).map((label, rank) => ({ label, rank }))
      .sort((a, b) => ((a.rank + w.year + labels.length) % 3) - ((b.rank + w.year + labels.length) % 3));
  }

  function renderQuestion(quiz: Quiz, label: string, question: string, joke: string) {
    const choices = quizChoices(quiz);
    return <ReelQuestion label={label} question={question} joke={joke} choices={choices.map(choice => choice.label)}
      onChoose={choice => choose(quiz, choices[choice].rank)} />;
  }

  function reaction(quiz: Quiz) {
    const answer = answers[quiz];
    if (answer === undefined) return null;
    const label = quizChoices(quiz).find(choice => choice.rank === answer)?.label;
    return <p className="we-caption">{answer === 0 ? 'Ci hai preso. Il conto conferma sotto giuramento.'
      : `Avevi puntato su «${label}». Ottima arringa, ma gli estratti conto avevano altro da dire.`}</p>;
  }

  function renderChapter(id: Chapter) {
    switch (id) {
      case 'cover': {
        return <>
          <div className="we-cover-title" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /><b /></div>
          <div className="we-cover-ink"><ChapterTitle label={to ? `1° gennaio — ${wrappedDate(to.date)}` : `Edizione ${w.year}`}><em>Il tuo</em><strong>{w.year}.</strong></ChapterTitle></div>
          <p className="we-cover-line">{firstName ? `${firstName}, ecco dov’è finito un anno.` : 'Un anno di cose che valgono la pena di ricordare.'}<span className="we-swipe">Scorri verso l’alto <span aria-hidden="true">↓</span></span></p>
        </>;
      }
      case 'macro-prompt':
        return renderQuestion('macro', 'Macroaree', 'Chi si è mangiato la fetta più grande?', 'Tutti i sospettati avevano accesso al portafoglio.');
      case 'macro-answer': {
        const top = data.macroAreas[0];
        return <><ChapterTitle label="Il verdetto">{top.label}</ChapterTitle>
          <p className="we-amount">{Math.round(top.share * 100)}%</p>
          <p className="we-lede">Di ogni 100 € di spesa, {Math.round(top.share * 100)} sono finiti qui. Il resto si è dovuto dividere le briciole.</p>
          {reaction('macro')}<p className="we-swipe">Scorri per aprire tutte le macroaree <span aria-hidden="true">↓</span></p></>;
      }
      case 'macro':
        return <><ChapterTitle label="Dove sono andate le uscite">Il <em>quadro generale.</em></ChapterTitle>
          <ul className="we-macros" role="list" aria-label="Quote di spesa per macroarea">{data.macroAreas.map((area, i) => <li key={area.id ?? ''}
            style={{ '--share': `${area.share * 100}%`, '--i': i } as CSSProperties}>
            <span>{area.label}</span><strong>{Math.round(area.share * 100)}%</strong>
          </li>)}</ul>
          <p className="we-swipe">Scorri per la domanda sulle categorie <span aria-hidden="true">↓</span></p>
        </>;
      case 'category-prompt':
        return renderQuestion('category', 'Zoom sulle categorie', 'Dove hai speso di più?', 'Scegli d’istinto. La memoria ha un suo sistema contabile.');
      case 'category-answer': {
        const winner = data.categories[0];
        const line = /affitt|\bcasa\b/i.test(winner.label) ? 'Casa si è fatta sentire anche quando eri fuori.'
          : /viagg|vacanz/i.test(winner.label) ? 'Il budget ha fatto il check-in prima di te.'
          : 'La concorrenza si è presentata. Gli scontrini hanno deciso.';
        return <><ChapterTitle label="La categoria al primo posto">{winner.label}</ChapterTitle>
          <Amount value={winner.total} /><p className="we-lede">{line}</p>{reaction('category')}
          <p className="we-swipe">Scorri per il resto della classifica <span aria-hidden="true">↓</span></p></>;
      }
      case 'category':
        return <><ChapterTitle label="Uscite per categoria">La <em>classifica.</em></ChapterTitle>
          <RankList items={data.categories.slice(0, 5).map(category => ({
            key: category.id, label: category.label, value: formatCurrency(category.total), open: () => openCategory(category),
          }))} /></>;
      case 'first': {
        const joke = /caff[eè]/i.test(first.label) ? 'Anno nuovo, solito bancone.'
          : /tren|bus|metro/i.test(first.label) ? `Il ${w.year} è partito con un posto prenotato.`
          : `Il ${wrappedDate(first.date)} il conto ha inaugurato la stagione degli scontrini.`;
        return <><ChapterTitle label="La prima spesa">{answers.first ? <>Eri <em>qui.</em></> : <>Da dove è <em>cominciato?</em></>}</ChapterTitle>
          <div className="we-flip" data-turned={answers.first || undefined}><div className="we-flip-inner">
            <button type="button" className="we-receipt we-receipt-back" onClick={revealFirst} aria-hidden={answers.first || undefined} tabIndex={answers.first ? -1 : 0}>
              <span>Il primo scontrino</span><strong aria-hidden="true" /><small>Gira lo scontrino</small>
            </button>
            <div className="we-flip-front" aria-hidden={!answers.first || undefined}><WrappedReceipt row={first} label="Prima spesa" /></div>
          </div></div>
          {answers.first && <div className="we-reveal" aria-live="polite"><p className="we-lede">{joke}</p><button className="we-puck" type="button" onClick={() => openMovement(first)}>Vedi il movimento</button></div>}
        </>;
      }
      case 'largest': {
        const line = /sardegna|mare/i.test(largest.label) ? 'Vista mare per te, brivido per il saldo.'
          : /viagg|vacanz|alloggio/i.test(`${largest.label} ${largest.category}`) ? 'Anche il saldo si ricorda quel viaggio.'
          : `Il ${wrappedDate(largest.date)} è arrivato il movimento che si è preso il primo posto.`;
        return <><ChapterTitle label="La singola spesa più costosa">{largest.label}</ChapterTitle>
          <Amount value={largest.amount} /><p className="we-lede">{line}</p>
          <button className="we-puck" type="button" onClick={() => openMovement(largest)}>Vedi il movimento</button></>;
      }
      case 'costs':
        return <><ChapterTitle label={data.expenseRanking.length === 5 ? 'Le 5 spese più costose' : 'Le spese più costose'}>Il podio <em>aveva compagnia.</em></ChapterTitle>
          <p className="we-lede">Il podio costava già abbastanza. Eppure ne sono arrivati altri. Sfoglia gli scontrini.</p><WrappedReceiptDeck rows={data.expenseRanking} onOpen={openMovement} /></>;
      case 'expenses':
        return <><ChapterTitle label="Uscite · Mesi conclusi">Mese per <em>mese.</em></ChapterTitle>
          <WrappedTimeline months={data.months} metric="expense" initial={Math.max(0, data.months.findIndex(month => month.key === w.peakMonth?.key))} /></>;
      case 'habit': {
        if (!answers.habit) return <><ChapterTitle label="Una spesa che ritorna">Quante volte hai segnato «{habit.description}»?</ChapterTitle>
          <WrappedDial value={answers.guess} max={Math.max(30, Math.ceil(habit.count * 1.5 / 10) * 10)}
            onChange={guess => setAnswers(previous => ({ ...previous, guess }))} /><button className="we-puck we-primary-action" type="button" onClick={revealHabit}>Scopri il numero</button></>;
        const joke = /caff[eè]/i.test(habit.description) ? 'A questo punto il barista poteva ordinare al posto tuo.'
          : habit.months >= 5 ? 'A forza di ritrovarla, poteva entrare in agenda.' : 'Una comparsa con più di una scena.';
        return <div className="we-reveal" key="habit-reveal" aria-live="polite"><ChapterTitle label="La spesa che tornava">«{habit.description}»</ChapterTitle>
          <p className="we-amount">{times(habit.count)}.</p><p className="we-lede">In {habit.months} {habit.months === 1 ? 'mese' : 'mesi'}. {joke}</p>
          <div className="we-stamps" aria-hidden="true">{Array.from({ length: Math.min(habit.count, 24) }, (_, i) => <i key={i} style={{ '--i': i } as CSSProperties} />)}</div>
          <p className="we-caption">{answers.guess === habit.count ? 'Ci hai preso.' : `La tua stima era ${times(answers.guess)}.`}</p></div>;
      }
      case 'recurring':
        return <><ChapterTitle label={data.recurring.length === 5 ? 'Le 5 spese più ricorrenti' : 'Le spese più ricorrenti'}>A volte <em>ritornano.</em></ChapterTitle>
          <p className="we-lede">Tocca una voce per vedere il totale e le singole spese.</p>
          <RankList items={data.recurring.map(item => ({ key: item.key, label: item.description, value: times(item.count), open: () => {
            const ids = new Set(item.transactionIds);
            open({ title: item.description, amount: item.total,
              caption: `${times(item.count)} · ${item.source === 'series' ? 'Stessa serie' : 'Stessa descrizione e categoria'}`,
              rows: data.expenses.filter(row => ids.has(row.id)) });
          } }))} />
        </>;
      case 'income-prompt':
        return renderQuestion('income', 'Entrate · Mesi conclusi', 'Quando il conto ha fatto festa?', 'Uno di questi mesi ha incassato più degli altri. Gli invitati: stipendio, bonifici e qualche comparsa.');
      case 'income-answer':
        return <><ChapterTitle label="Il mese con più entrate">{bestIncome.label}</ChapterTitle>
          <Amount value={bestIncome.income} /><p className="we-lede">Il conto ha letto la notifica del bonifico due volte. Per sicurezza.</p>
          {reaction('income')}<p className="we-swipe">Scorri per vedere da dove sono arrivate <span aria-hidden="true">↓</span></p></>;
      case 'income': {
        const monthAverage = data.months.length ? data.months.reduce((sum, month) => sum + month.income, 0) / data.months.length : null;
        const comparison = w.incomeComparison;
        return <><ChapterTitle label="Entrate ricevute">E dall’altra <em>parte?</em></ChapterTitle><Amount value={data.incomeTotal} />
          {bestIncome && <p className="we-lede">{bestIncome.label} si è preso il primo posto{bestIncome.incomeRows.some(row => /quattordicesima|tredicesima/i.test(row.label)) ? ', con una mensilità in più a fare il tifo.' : ' tra i mesi conclusi.'}</p>}
          {monthAverage !== null && <p className="we-detail-line"><span>Media dei mesi conclusi</span><strong>{formatCurrency(monthAverage)}</strong></p>}
          <dl className="we-facts">{data.incomeSources.slice(0, 3).map((source, i) => <div key={i}><dt>{source.label}</dt><dd>{formatCurrency(source.amount)}</dd></div>)}</dl>
          {comparison && <p className="we-caption">{formatCurrency(comparison.delta, { sign: true })} rispetto all’anno prima. {incomeComparisonPeriodText(comparison)}</p>}
        </>;
      }
      case 'incomeMonths':
        return <><ChapterTitle label={incomeView === 'ranking' ? 'Il mese con più entrate · Mesi conclusi' : 'Entrate · Mesi conclusi'}>{incomeView === 'ranking' ? bestIncome.label : <>Mese per <em>mese.</em></>}</ChapterTitle>
          {incomeView === 'ranking' && <Amount value={bestIncome.income} />}
          <div className="we-switch" aria-label="Visualizzazione entrate" role="group">
            <button className="we-puck" type="button" aria-pressed={incomeView === 'ranking'} onClick={() => setIncomeView('ranking')}>{data.incomeRanking.length === 5 ? 'Top 5 mesi' : 'Classifica mesi'}</button>
            <button className="we-puck" type="button" aria-pressed={incomeView === 'timeline'} onClick={() => setIncomeView('timeline')}>Mese per mese</button>
          </div>
          {incomeView === 'ranking'
            ? <RankList items={data.incomeRanking.map(month => ({ key: month.key, label: month.label, value: formatCurrency(month.income), open: () => openIncomeMonth(month) }))} />
            : <WrappedTimeline months={data.months} metric="income" initial={data.months.indexOf(bestIncome)} onIncomeMonth={openIncomeMonth} />}
        </>;
      case 'investment': {
        const investment = data.investment!;
        return <><ChapterTitle label="Investimenti registrati">Soldi in <em>missione.</em></ChapterTitle><Amount value={investment.net} sign />
          <p className="we-lede">Versamenti netti. Il capitale ha preso servizio. {investment.activeMonths > 0 && `Hai versato in ${investment.activeMonths} ${investment.activeMonths === 1 ? 'mese' : 'mesi'}.`}</p>
          <dl className="we-facts"><div><dt>Versati</dt><dd>{formatCurrency(investment.deposits)}</dd></div><div><dt>Prelevati</dt><dd>{formatCurrency(investment.withdrawals)}</dd></div></dl>
          {data.months.some(month => month.deposits || month.withdrawals) && <><p className="we-caption">Mesi conclusi</p><WrappedTimeline months={data.months} metric="invest" initial={Math.max(0, data.months.findIndex(month => month.deposits || month.withdrawals))} /></>}
        </>;
      }
      case 'worth': {
        const metric = enableInvestments ? 'total' : 'liquidity';
        return <><ChapterTitle label="Da inizio anno all’ultima rilevazione">{enableInvestments ? <>Come è cambiato il <em>patrimonio.</em></> : <>Come è cambiata la <em>liquidità.</em></>}</ChapterTitle>
          <Amount value={to[metric] - from[metric]} sign />
          <dl className="we-facts"><div><dt>{wrappedDate(from.date)}</dt><dd>{formatCurrency(from[metric])}</dd></div><div><dt>{wrappedDate(to.date)}</dt><dd>{formatCurrency(to[metric])}</dd></div></dl>
          <details className="we-more"><summary>Da dove viene</summary><p>Liquidità · {formatCurrency(from.liquidity)} → {formatCurrency(to.liquidity)}</p>
            {enableInvestments && <p>Investimenti · {formatCurrency(from.investments)} → {formatCurrency(to.investments)}</p>}
          </details></>;
      }
      case 'summary':
        return <><ChapterTitle label={`Sunny Wrapped ${w.year}`}>Il tuo anno <em>in breve.</em></ChapterTitle>
          <WrappedKeepsakeCard w={w} featured={featured} />
          <details className="we-more"><summary>I numeri del periodo</summary>
            <p>Spese registrate · {formatCurrency(data.expenseTotal)}</p>
            <p>Entrate ricevute · {formatCurrency(data.incomeTotal)}</p>
            {w.peakMonth && <p>Mese con più uscite · {w.peakMonth.label}</p>}
            {bestIncome && <p>Mese con più entrate · {bestIncome.label}</p>}
            {data.months.length > 0 && <p>Uscite medie dei mesi conclusi · {formatCurrency(w.expenseMonthlyAvg)}</p>}
            {w.savingStreak >= 2 && <p>Mesi conclusi di fila con flusso positivo · {w.savingStreak}</p>}
            <p>Flusso netto del periodo{w.hasPlanned && ", compreso il programmato"} · {formatCurrency(w.saved, { sign: true })}</p>
            {w.hasPlanned && <p>La scheda, quando indica il programmato, comprende anche i movimenti previsti.</p>}
          </details>
          {previousGoal !== undefined && <p className="we-lede">Nel Wrapped {w.year - 1} avevi scelto di mettere da parte <strong>{formatCurrency(previousGoal)} al mese</strong>.</p>}
          <div className="we-summary-actions"><button className="we-puck" type="button" onClick={() => go('goal', true)}>Imposta l’obiettivo {w.year + 1}</button>
            <button className="we-puck" type="button" onClick={() => { setAnswers(initialAnswers); setIncomeView('ranking'); setCycle(value => value + 1); go('cover', true); }}>Ricomincia</button></div></>;
      case 'goal':
        return <WrappedGoalScreen w={w} savedTarget={nextGoal} onClose={onClose} onSave={onSaveGoal} />;
    }
  }
  const detail = detailTrail[detailTrail.length - 1];
  return <main ref={shell} className="we-shell" data-theme={active.theme} data-chapter={active.id}>
    <header className="we-header">
      <div className="we-top"><div><ArcLogo size={23} /><span>Sunny Wrapped</span></div>
        <button type="button" className="we-circle" aria-label="Chiudi Wrapped" onClick={onClose}>×</button>
      </div>
    </header>
    <div ref={viewport} className="we-viewport" data-wrapped-feed tabIndex={0} role="region" aria-label="Retrospettiva scorrevole"
      onScroll={syncChapter} onKeyDown={event => {
        if (event.defaultPrevented || event.target instanceof Element && event.target.closest('button,input,summary,[data-local-gesture]')) return;
        const direction = ['ArrowDown', 'PageDown'].includes(event.key) ? 1 : ['ArrowUp', 'PageUp'].includes(event.key) ? -1 : 0;
        const next = direction && visible[index + direction];
        if (!next) return;
        const view = event.currentTarget;
        const panel = view.children[index] as HTMLElement | undefined;
        if (panel && panel.offsetHeight > view.clientHeight + 4) {
          const offset = view.scrollTop - panel.offsetTop;
          if (direction < 0 ? offset > 4 : offset + view.clientHeight < panel.offsetHeight - 4) return;
        }
        event.preventDefault();
        go(next.id);
      }}>
      {visible.map(item => <section key={item.id} className="we-reel" data-theme={item.theme} data-wrapped-panel={item.id}
        aria-current={item.id === active.id ? 'true' : undefined} data-wrapped-summary={item.id === 'summary' || undefined}>
        <div className="we-scene" key={cycle}>{renderChapter(item.id)}</div>
      </section>)}
    </div>
    {detail && <DetailSheet detail={detail} openMovement={openMovement} onClose={() => setDetailTrail([])}
      onBack={detailTrail.length > 1 ? () => setDetailTrail(trail => trail.slice(0, -1)) : undefined} />}
  </main>;
}
