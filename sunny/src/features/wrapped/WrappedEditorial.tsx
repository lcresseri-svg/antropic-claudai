import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ArcLogo } from '../../shared/components/ArcLogo';
import { formatCurrency } from '../../utils';
import type { WealthPoint } from '../dashboard/wealthAnalytics';
import { WrappedDial, WrappedReceipt, WrappedReceiptDeck, WrappedTimeline, times, wrappedDate } from './WrappedEditorialControls';
import { WrappedKeepsakeCard } from './WrappedKeepsakeCard';
import { incomeComparisonPeriodText } from './wrappedIncomeCopy';
import type { WrappedEditorialData, WrappedEditorialMonth, WrappedMovement } from './wrappedEditorial';
import type { WrappedStoryId, YearWrapped } from './yearWrapped';
import './wrappedEditorial.css';

const chapters = [
  { id: 'cover', label: 'Copertina', theme: 'sun' },
  { id: 'macro', label: 'Macroaree', theme: 'blue' },
  { id: 'category', label: 'Categorie più costose', theme: 'cream' },
  { id: 'first', label: 'Prima spesa', theme: 'green' },
  { id: 'largest', label: 'Spesa più costosa', theme: 'pink' },
  { id: 'costs', label: 'Spese più costose', theme: 'green' },
  { id: 'expenses', label: 'Uscite mese per mese', theme: 'blue' },
  { id: 'habit', label: 'Una spesa che ritorna', theme: 'pink' },
  { id: 'recurring', label: 'Spese più ricorrenti', theme: 'burgundy' },
  { id: 'income', label: 'Totale entrate', theme: 'sun' },
  { id: 'incomeMonths', label: 'Mesi con più entrate', theme: 'green' },
  { id: 'investment', label: 'Investimenti', theme: 'blue' },
  { id: 'worth', label: 'Patrimonio', theme: 'night' },
  { id: 'summary', label: 'Riepilogo', theme: 'sun' },
] as const;
type Chapter = typeof chapters[number]['id'];
type Detail = { title: string; caption?: string; amount?: number; rows?: WrappedMovement[] };
type Ranking = { key: string; label: string; value: string; open: () => void };
const initialAnswers = { category: undefined as string | undefined, first: false, habit: false, guess: 10 };

function ChapterTitle({ label, children }: { label: string; children: ReactNode }) {
  return <><p className="we-kicker">{label}</p><h2 data-heading tabIndex={-1}>{children}</h2></>;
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
  onGoal: () => void;
  onSummary: () => void;
}

export function WrappedEditorial({ data, w, wealth, name, enableInvestments, featured, onClose, onGoal, onSummary }: Props) {
  const [chapter, setChapter] = useState<Chapter>('cover');
  const [direction, setDirection] = useState<'next' | 'prev'>('next');
  const [answers, setAnswers] = useState(initialAnswers);
  const [selectedMacro, setSelectedMacro] = useState<string | null | undefined>();
  const [incomeView, setIncomeView] = useState<'ranking' | 'timeline'>('ranking');
  const [detailTrail, setDetailTrail] = useState<Detail[]>([]);
  const [showIndex, setShowIndex] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDialogElement>(null);
  const touch = useRef<{ x: number; y: number }>();
  const firstName = name?.trim().split(/\s+/)[0];
  const first = data.expenses[0];
  const largest = data.expenseRanking[0];
  const habit = data.recurring[0];
  const bestIncome = data.incomeRanking[0];
  const from = wealth[0], to = wealth[wealth.length - 1];
  const hasWorth = wealth.length >= 2 && w.realizedCount > 0;
  const available: Record<Chapter, boolean> = {
    cover: true, macro: data.macroAreas.some(area => area.id !== null), category: data.categories.length > 0,
    first: !!first, largest: !!largest && data.expenses.length > 1, costs: data.expenseRanking.length > 1,
    expenses: data.months.some(month => month.expense > 0), habit: !!habit, recurring: !!habit,
    income: data.incomeTotal > 0, incomeMonths: !!bestIncome, investment: !!data.investment,
    worth: hasWorth, summary: true,
  };
  const visible = chapters.filter(item => available[item.id]);
  const index = Math.max(0, visible.findIndex(item => item.id === chapter));
  const active = visible[index];
  const isSummary = active.id === 'summary';
  useEffect(() => { if (isSummary) onSummary(); }, [isSummary, onSummary]);
  useLayoutEffect(() => {
    const view = viewport.current;
    if (!view) return;
    view.scrollTop = 0;
    view.querySelector<HTMLElement>('[data-heading]')?.focus({ preventScroll: true });
  }, [active.id, answers.category, answers.first, answers.habit]);
  useLayoutEffect(() => {
    const dialog = menu.current;
    if (!dialog || !showIndex) return;
    dialog.showModal();
    return () => dialog.close();
  }, [showIndex]);

  function go(i: number) {
    if (!visible[i]) return;
    setDirection(i >= index ? 'next' : 'prev');
    setChapter(visible[i].id);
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
  const choose = (choice: string) => setAnswers(current => ({ ...current, category: choice }));
  const revealFirst = () => setAnswers(current => ({ ...current, first: true }));
  const revealHabit = () => setAnswers(current => ({ ...current, habit: true }));

  let action = { text: 'Continua', run: () => go(index + 1) };
  if (active.id === 'cover') action = { ...action, text: 'Inizia' };
  if (active.id === 'category' && data.categories.length >= 2 && answers.category === undefined) action = { text: 'Mostra la risposta', run: () => choose('') };
  if (active.id === 'first' && !answers.first) action = { text: 'Gira lo scontrino', run: revealFirst };
  if (active.id === 'habit' && !answers.habit) action = { text: 'Scopri il numero', run: revealHabit };
  if (isSummary) action = { text: 'Ricomincia', run: () => { setAnswers(initialAnswers); setSelectedMacro(undefined); setIncomeView('ranking'); go(0); } };

  function renderChapter() {
    switch (active.id) {
      case 'cover': {
        return <>
          <div className="we-cover-title" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /><b /></div>
          <div className="we-cover-ink"><ChapterTitle label={to ? `1° gennaio — ${wrappedDate(to.date)}` : `Edizione ${w.year}`}><em>Il tuo</em><strong>{w.year}.</strong></ChapterTitle></div>
          <p className="we-cover-line">{firstName ? `${firstName}, ecco dov’è finito un anno.` : 'Un anno di cose che valgono la pena di ricordare.'}</p>
        </>;
      }
      case 'macro': {
        const macro = data.macroAreas.find(area => area.id === selectedMacro) ?? data.macroAreas[0];
        const top = data.macroAreas[0];
        return <><ChapterTitle label="Dove sono andate le uscite">Prima, da <em>lontano.</em></ChapterTitle>
          <p className="we-lede">«{top.label}» si è presa {Math.round(top.share * 100)} € su ogni 100 € di spese registrate.</p>
          <div className="we-macros" aria-label="Macroaree di spesa">{data.macroAreas.map((area, i) => <button key={area.id ?? ''} type="button"
            style={{ '--share': `${area.share * 100}%`, '--i': i } as CSSProperties} aria-pressed={macro.id === area.id} onClick={() => setSelectedMacro(area.id)}>
            <span>{area.label}</span><strong>{Math.round(area.share * 100)}%</strong>
          </button>)}</div>
          <p className="we-detail-line"><strong>{macro.label}</strong><strong>{formatCurrency(macro.total)}</strong></p>
          <RankList items={data.categories.filter(category => macro.categoryIds.includes(category.id)).map(category => ({
            key: category.id, label: category.label, value: formatCurrency(category.total), open: () => openCategory(category),
          }))} />
        </>;
      }
      case 'category': {
        const winner = data.categories[0];
        if (data.categories.length >= 2 && answers.category === undefined) {
          const options = data.categories.slice(0, 3);
          const rotation = (Math.abs(Math.round(data.expenseTotal * 100)) + w.year) % options.length;
          const choices = [...options.slice(rotation), ...options.slice(0, rotation)];
          return <><ChapterTitle label="Zoom sulle categorie">Dove hai speso di più?</ChapterTitle><div className="we-choices">
            {choices.map((category, i) => <button key={category.id} type="button" onClick={() => choose(category.id)} className="we-choice" style={{ '--i': i } as CSSProperties}>
              <span aria-hidden="true">{'ABC'[i]}</span><strong>{category.label}</strong><span aria-hidden="true">›</span>
            </button>)}
          </div></>;
        }
        const chosen = data.categories.find(category => category.id === answers.category);
        const result = chosen?.id === winner.id ? 'Ci hai preso.' : chosen ? `Avevi scelto «${chosen.label}».` : '';
        const line = /affitt|\bcasa\b/i.test(winner.label) ? 'Casa si è fatta sentire anche quando eri fuori.'
          : /viagg|vacanz/i.test(winner.label) ? 'Il budget ha fatto il check-in prima di te.'
          : `Circa ${Math.round(winner.share * 100)} € su ogni 100 € di uscite sono finiti qui.`;
        return <div className="we-reveal" key="category-reveal" aria-live="polite">
          <ChapterTitle label={data.categories.length >= 5 ? 'Le 5 categorie per spesa' : 'Le categorie per spesa'}>{winner.label}</ChapterTitle>
          <Amount value={winner.total} /><p className="we-lede">{line}</p>
          <RankList items={data.categories.slice(0, 5).map(category => ({
            key: category.id, label: category.label, value: formatCurrency(category.total), open: () => openCategory(category),
          }))} />
          {result && <p className="we-caption">{result}</p>}
        </div>;
      }
      case 'first': {
        const joke = /caff[eè]/i.test(first.label) ? 'Anno nuovo, solito bancone.'
          : /tren|bus|metro/i.test(first.label) ? `Il ${w.year} è partito con un posto prenotato.`
          : `Il ${w.year} di Sunny è iniziato così, il ${wrappedDate(first.date)}.`;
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
          <p className="we-lede">Sfoglia gli scontrini, dal più costoso.</p><WrappedReceiptDeck rows={data.expenseRanking} onOpen={openMovement} /></>;
      case 'expenses':
        return <><ChapterTitle label="Uscite · Mesi conclusi">Mese per <em>mese.</em></ChapterTitle>
          <WrappedTimeline months={data.months} metric="expense" initial={Math.max(0, data.months.findIndex(month => month.key === w.peakMonth?.key))} /></>;
      case 'habit': {
        if (!answers.habit) return <><ChapterTitle label="Una spesa che ritorna">Quante volte hai segnato «{habit.description}»?</ChapterTitle>
          <WrappedDial value={answers.guess} max={Math.max(30, Math.ceil(habit.count * 1.5 / 10) * 10)}
            onChange={guess => setAnswers(previous => ({ ...previous, guess }))} /><p className="we-caption">Gira la ghiera per fare la tua stima.</p></>;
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
          <p className="we-lede">Versamenti netti. {investment.activeMonths > 0 && `Hai versato in ${investment.activeMonths} ${investment.activeMonths === 1 ? 'mese' : 'mesi'}.`}</p>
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
          <button className="we-puck" type="button" onClick={onGoal}>Imposta l’obiettivo {w.year + 1}</button></>;
    }
  }
  const detail = detailTrail[detailTrail.length - 1];
  return <main className="we-shell" data-theme={active.id === 'category' && answers.category !== undefined ? 'burgundy' : active.theme}
    data-chapter={active.id} onKeyDown={event => {
      if (event.defaultPrevented || event.target instanceof Element && event.target.closest('button,input,summary,[data-local-gesture],.we-sheet')) return;
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault(); go(index + (event.key === 'ArrowRight' ? 1 : -1));
      }
    }}>
    <header className="we-header">
      <div className="we-progress" aria-hidden="true">{visible.map((item, i) => <i key={item.id} data-progress={i === index ? 'current' : i < index ? 'past' : 'next'} />)}</div>
      <div className="we-top"><div><ArcLogo size={23} /><span>Sunny Wrapped</span></div>
        <button type="button" className="we-text-button" onClick={() => setShowIndex(true)}>Capitoli</button>
        <button type="button" className="we-circle" aria-label="Chiudi Wrapped" onClick={onClose}>×</button>
      </div>
    </header>
    <div ref={viewport} className="we-viewport" data-wrapped-feed onTouchStart={event => {
      touch.current = undefined;
      if (event.touches.length !== 1 || event.currentTarget.scrollHeight > event.currentTarget.clientHeight + 4
        || event.target instanceof Element && event.target.closest('button,input,summary,[data-local-gesture]')) return;
      const point = event.touches[0]; touch.current = { x: point.clientX, y: point.clientY };
    }} onTouchEnd={event => {
      const start = touch.current, end = event.changedTouches[0]; touch.current = undefined;
      if (!start || !end) return;
      const dy = end.clientY - start.y;
      if (Math.abs(dy) > 46 && Math.abs(dy) > Math.abs(end.clientX - start.x) * 1.35) go(index + (dy < 0 ? 1 : -1));
    }} onTouchCancel={() => { touch.current = undefined; }}>
      <section key={active.id} className="we-scene" data-direction={direction} data-wrapped-panel={active.id}
        data-wrapped-summary={isSummary || undefined}>{renderChapter()}</section>
    </div>
    <footer className="we-footer">
      <button className="we-circle" type="button" onClick={() => go(index - 1)} disabled={index === 0} aria-label="Capitolo precedente">‹</button>
      <button className="we-primary" type="button" onClick={action.run}>{action.text}</button>
      <button className="we-circle" type="button" onClick={() => go(index + 1)} disabled={isSummary} aria-label="Capitolo successivo">›</button>
    </footer>
    {showIndex && <dialog ref={menu} className="we-sheet" aria-label="Capitoli di Sunny Wrapped" onCancel={event => { event.preventDefault(); event.stopPropagation(); setShowIndex(false); }}>
      <header><h2>Capitoli</h2><button className="we-circle" type="button" aria-label="Chiudi capitoli" onClick={() => setShowIndex(false)}>×</button></header>
      <ul className="we-detail-rows">{visible.map((item, i) => <li key={item.id}><button type="button" data-wrapped-chapter-link={item.id} aria-current={i === index ? 'step' : undefined}
        onClick={() => { setShowIndex(false); go(i); }}><span>{item.label}</span><span aria-hidden="true">›</span></button></li>)}</ul>
    </dialog>}
    {detail && <DetailSheet detail={detail} openMovement={openMovement} onClose={() => setDetailTrail([])}
      onBack={detailTrail.length > 1 ? () => setDetailTrail(trail => trail.slice(0, -1)) : undefined} />}
  </main>;
}
