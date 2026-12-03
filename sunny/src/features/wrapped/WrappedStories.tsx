import type { CSSProperties, ReactNode } from 'react';
import { formatCurrency, formatEuroRound } from '../../utils';
import type { WrappedStoryId, WrappedVsPrev, YearWrapped } from './yearWrapped';
import { WrappedMacroAreas } from './WrappedMacroAreas';
import { incomeComparisonPeriodText } from './wrappedIncomeCopy';
import './wrappedStories.css';

const nf = new Intl.NumberFormat('it-IT');
const monthCount = (n: number) => `${nf.format(n)} ${n === 1 ? 'mese' : 'mesi'}`;
const movementCount = (n: number) => `${nf.format(n)} ${n === 1 ? 'movimento' : 'movimenti'}`;
const shareWidth = (fraction: number) => `${Math.min(1, Math.max(0, fraction)) * 100}%`;

/** Keeps the decimal and currency together while the integer anchors the composition. */
function splitAmount(n: number): [string, string] {
  const amount = formatCurrency(n);
  const comma = amount.lastIndexOf(',');
  return comma < 0 ? [amount, ''] : [amount.slice(0, comma), amount.slice(comma)];
}

function splitPercent(fraction: number, signed = false): [string, string] {
  const value = Math.round(fraction * 1000) / 10;
  const [whole, decimal = '0'] = Math.abs(value).toFixed(1).split('.');
  const sign = value < 0 ? '−' : signed && value > 0 ? '+' : '';
  return [`${sign}${whole}`, decimal === '0' ? '%' : `,${decimal}%`];
}

type Tone = 'gold' | 'green' | 'red';

function Big({ head, tail, size, tone }: { head: string; tail?: string; size: number; tone?: Tone }) {
  const digitWidth = Array.from(head).reduce((width, character) =>
    width + (character === '.' || /\s/.test(character) ? 0.3 : 0.64), 0);
  const figureWidth = digitWidth + (tail?.length ?? 0) * 0.3;
  const style = {
    '--wrapped-figure-size': `${size}px`,
    '--wrapped-figure-fit': `${100 / Math.max(1, figureWidth)}cqi`,
  } as CSSProperties;

  return (
    <p className={`wrapped-figure${tone ? ` wrapped-figure--${tone}` : ''}`} style={style}>
      {head}{tail && <span className="wrapped-figure-tail">{tail}</span>}
    </p>
  );
}

function Amount({ value, size, tone }: { value: number; size: number; tone?: Tone }) {
  const [head, tail] = splitAmount(value);
  return <Big head={head} tail={tail} size={size} tone={tone} />;
}

function Story({ id, label, children, punch, note, planned }: {
  id: WrappedStoryId;
  label: string;
  children: ReactNode;
  punch?: string;
  note?: ReactNode;
  planned?: boolean;
}) {
  return (
    <article className={`wrapped-story wrapped-story--${id}`} data-planned={planned || undefined}>
      <h2 className="wrapped-story-kicker">{label}</h2>
      {children}
      {punch && <p className="wrapped-story-punch">{punch}</p>}
      {note && <p className="wrapped-story-note">{note}</p>}
    </article>
  );
}

function MetricStrip({ metrics }: { metrics: [string, string][] }) {
  return (
    <dl className="wrapped-metric-strip">
      {metrics.map(([label, value]) => (
        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
      ))}
    </dl>
  );
}

function IncomeComparison({ w }: { w: YearWrapped }) {
  const comparison = w.incomeComparison;
  if (!comparison) return null;

  const max = Math.max(comparison.previous, comparison.current);
  const rows = [[w.year - 1, comparison.previous], [w.year, comparison.current]];
  return (
    <div className="wrapped-income-comparison" role="group" aria-label="Entrate incassate nello stesso periodo">
      {rows.map(([year, amount]) => (
        <div key={year} className="wrapped-income-row">
          <span>{year}</span>
          <span className="wrapped-income-track" aria-hidden="true"><i style={{ width: shareWidth(amount / max) }} /></span>
          <strong>{formatCurrency(amount)}</strong>
        </div>
      ))}
    </div>
  );
}

function CategoryRanks({ w }: { w: YearWrapped }) {
  return (
    <ol className="wrapped-ranks" aria-label="Categorie con le maggiori uscite">
      {w.categories.slice(0, 3).map(category => (
        <li key={category.id} className="wrapped-rank" style={{ '--wrapped-category': category.color } as CSSProperties}>
          <span className="wrapped-rank-place">
            <span className="sr-only">Posizione </span>{w.categories.findIndex(item => item.total === category.total) + 1}
          </span>
          <div className="wrapped-rank-heading">
            <span className="wrapped-rank-label">{category.label}</span>
            <strong>{Math.round(category.share * 100)}%</strong>
          </div>
          <span className="wrapped-rank-track" aria-hidden="true"><i style={{ width: shareWidth(category.share) }} /></span>
          <p className="wrapped-rank-amount">{formatCurrency(category.total)}</p>
        </li>
      ))}
    </ol>
  );
}

function MonthHistogram({ w }: { w: YearWrapped }) {
  const max = Math.max(...w.months.map(month => month.expense), 1);
  return (
    <ol className="wrapped-month-chart" aria-label="Uscite mese per mese">
      {w.months.map(month => {
        const peak = month.key === w.peakMonth?.key;
        const light = month.key === w.lightestMonth?.key && !peak;
        const value = `${month.label}, ${formatCurrency(month.expense)}`;
        return (
          <li key={month.key} title={value} aria-label={value}
            className={`wrapped-month-column${peak ? ' wrapped-month-column--peak' : light ? ' wrapped-month-column--light' : ''}`}>
            <span className="wrapped-month-plot" aria-hidden="true">
              <i className="wrapped-month-bar" style={{ height: shareWidth(month.expense / max) }} />
            </span>
            <span className="wrapped-month-label" aria-hidden="true">{month.initial}</span>
          </li>
        );
      })}
    </ol>
  );
}

function InvestedGrid({ w }: { w: YearWrapped }) {
  return (
    <ol className="wrapped-invest-grid" aria-label="Versamenti netti mese per mese">
      {w.months.map(month => {
        const amount = `${month.label}, ${formatCurrency(month.invest)}`;
        return (
          <li key={month.key} title={amount} aria-label={amount}
            className={`wrapped-invest-month${month.invest > 0 ? ' wrapped-invest-month--active' : ''}`}>
            <span aria-hidden="true">{month.label.slice(0, 3)}</span>
          </li>
        );
      })}
    </ol>
  );
}

function NetWorthChart({ values }: { values: number[] }) {
  const min = Math.min(...values), max = Math.max(...values);
  const range = max - min;
  const x = (index: number) => 4 + (index / Math.max(1, values.length - 1)) * 312;
  const y = (value: number) => range ? 84 - ((value - min) / range) * 72 : 48;
  const line = values.map((value, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(' ');

  return (
    <svg viewBox="0 0 320 96" className="wrapped-worth-chart" preserveAspectRatio="none" aria-hidden="true">
      <path d={`${line} L316,96 L4,96 Z`} fill="rgb(var(--c-gold) / 0.13)" />
      <path d={line} fill="none" stroke="rgb(var(--c-gold))" strokeWidth="2.2"
        strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r="0.1"
        fill="rgb(var(--c-gold))" stroke="rgb(var(--c-gold))" strokeWidth="6.4" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function StreakCalendar({ w }: { w: YearWrapped }) {
  const start = w.months.length - w.savingStreak;
  return (
    <div className="wrapped-streak-calendar">
      <div className="wrapped-streak-lead">
        <Big head={nf.format(w.savingStreak)} size={126} tone="gold" />
        <span>mesi di fila</span>
      </div>
      <ol className="wrapped-streak-grid" aria-label="Serie di mesi con flusso netto positivo">
        {w.months.map((month, index) => {
          const inStreak = index >= start;
          const negative = month.txCount > 0 && month.net < 0;
          const value = `${month.label}, ${inStreak ? 'nella serie, ' : ''}${formatCurrency(month.net)}`;
          return (
            <li key={month.key} title={value} aria-label={value}
              className={`wrapped-streak-month${inStreak ? ' wrapped-streak-month--active' : negative ? ' wrapped-streak-month--negative' : ''}`}>
              <span aria-hidden="true">{month.label.slice(0, 3)}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function CountRhythm({ w }: { w: YearWrapped }) {
  const max = Math.max(1, ...w.months.map(month => month.txCount));
  return (
    <ol className="wrapped-count-rhythm" aria-label="Movimenti mese per mese">
      {w.months.map(month => {
        const value = `${month.label}, ${movementCount(month.txCount)}`;
        return (
          <li key={month.key} title={value} aria-label={value}>
            <i aria-hidden="true" style={{ height: shareWidth(month.txCount / max) }} />
            <span aria-hidden="true">{month.initial}</span>
          </li>
        );
      })}
    </ol>
  );
}

function plannedNote(w: YearWrapped): string | undefined {
  if (!w.hasPlanned) return undefined;
  const last = w.months[w.months.length - 1]?.label.toLowerCase();
  return `Il racconto comprende ${movementCount(w.plannedCount)} in programma${last ? ` per ${last}` : ''}.`;
}

function comparisonPunch({ expensePct, savedPct }: WrappedVsPrev): string {
  const spentLess = expensePct !== null && expensePct < 0;
  const spentMore = expensePct !== null && expensePct > 0;
  const savedMore = savedPct !== null && savedPct > 0;
  const savedLess = savedPct !== null && savedPct < 0;

  if (spentLess && savedMore) return 'Meno uscite e un flusso netto più alto.';
  if (spentLess) return 'Le uscite sono diminuite.';
  if (spentMore && savedMore) return 'Uscite e flusso netto sono aumentati.';
  if (spentMore) return 'Le uscite sono aumentate.';
  if (savedMore) return 'Il flusso netto è aumentato.';
  if (savedLess) return 'Il flusso netto è diminuito.';
  return 'I valori a confronto sono in linea.';
}

export function WrappedStoryBody({ id, w, headline, durationLabel }: {
  id: WrappedStoryId;
  w: YearWrapped;
  headline?: string;
  durationLabel?: string;
}) {
  switch (id) {
    case 'cover': {
      const planned = plannedNote(w);
      return (
        <article className="wrapped-story wrapped-story--cover">
          <div className="wrapped-cover-art">
            <div className="wrapped-cover-arc" aria-hidden="true"><span /><span /><span /></div>
            <h1 className="wrapped-cover-title">
              <span className="wrapped-cover-label">Sunny Wrapped {w.year}</span>{' '}
              <span className="wrapped-cover-year">Anche noi l’abbiamo fatto.</span>
            </h1>
          </div>
          <p className="wrapped-cover-headline">{headline ?? 'Un anno di scelte, spese e traguardi.'}</p>
          <div className="wrapped-cover-meta">
            <span>{monthCount(w.monthsCovered)}</span>
            <span>{movementCount(w.txCount)}</span>
            {durationLabel && <span>{durationLabel}</span>}
          </div>
          {planned && <p className="wrapped-story-note">{planned}</p>}
        </article>
      );
    }

    case 'expense': {
      const peak = w.peakMonth;
      const light = w.lightestMonth;
      const lighter = peak && light && light.expense * 2 < peak.expense;
      return (
        <Story id={id} label="Uscite dell’anno"
          punch={lighter ? 'Il mese più leggero è costato meno della metà del più caro.' : undefined}
          note={w.hasPlanned ? 'Il totale comprende le uscite in programma.' : undefined}>
          <div className="wrapped-expense-hero">
            <Amount value={w.expenseTotal} size={98} />
            <span className="wrapped-expense-rule" aria-hidden="true" />
          </div>
          <MetricStrip metrics={[
            ['Media mensile', formatCurrency(w.expenseMonthlyAvg)],
            ['Periodo', monthCount(w.monthsCovered)],
          ]} />
        </Story>
      );
    }

    case 'income': {
      const plannedOnly = w.incomeReceivedTotal <= 0;
      const amount = plannedOnly ? w.incomePlannedTotal : w.incomeReceivedTotal;
      const comparison = w.incomeComparison;
      const grew = comparison !== null && comparison.delta > 0;
      const growth = grew ? splitPercent(comparison.deltaPct, true).join('') : null;
      return (
        <Story id={id} planned={plannedOnly} label={plannedOnly ? 'Entrate in programma' : 'Entrate incassate'}
          punch={plannedOnly ? 'Queste somme sono previste e non ancora in tasca.'
            : grew ? 'Quest’anno sono entrati più soldi.' : undefined}
          note={<>
            {formatCurrency(amount / w.monthsCovered)} al mese in media su {monthCount(w.monthsCovered)}.
            {comparison && (comparison.delta === 0 ? ' Incassi in linea con lo stesso periodo dell’anno scorso.'
              : <> {formatCurrency(Math.abs(comparison.delta))}{grew ? ' in più' : ' in meno'} rispetto allo stesso periodo dell’anno scorso.</>)}
            {!plannedOnly && w.incomePlannedTotal > 0 && <> In programma ci sono anche {formatCurrency(w.incomePlannedTotal)} da incassare.</>}
            {comparison && <> {incomeComparisonPeriodText(comparison)}</>}
          </>}>
          <div className="wrapped-income-hero">
            <Amount value={amount} size={98} tone={plannedOnly ? 'gold' : 'green'} />
            {growth && growth !== '0%' && <span className="wrapped-income-badge">{growth} di entrate incassate</span>}
          </div>
          <IncomeComparison w={w} />
        </Story>
      );
    }

    case 'macroAreas': {
      const top = w.macroAreas[0];
      if (!top) return null;
      const style = { '--wrapped-share': shareWidth(top.share), '--wrapped-category': top.color } as CSSProperties;
      const hasMajority = top.id !== null && top.share > 0.5 && w.macroAreas.length > 1 && !w.hasPlanned;
      return (
        <Story id={id} label="Le grandi aree del tuo anno"
          punch={hasMajority ? 'In parlamento questa macroarea governerebbe da sola.' : undefined}
          note={<>Quote sulle uscite, secondo le tue categorie attuali.{w.hasPlanned && ' Il programmato è compreso.'}</>}>
          <div className="wrapped-macro-lead">
            <div className="wrapped-macro-ring" style={style}>
              <Big head={String(Math.round(top.share * 100))} tail="%" size={50} tone="gold" />
            </div>
            <h3 className="wrapped-story-name"><span aria-hidden="true">{top.icon}</span> {top.label}</h3>
          </div>
          <div className="wrapped-macro-distribution"><WrappedMacroAreas areas={w.macroAreas} /></div>
        </Story>
      );
    }

    case 'frequentExpense': {
      const frequent = w.frequentExpense;
      if (!frequent) return null;
      return (
        <Story id={id} label="La voce che torna più spesso"
          punch={frequent.count >= 6 && frequent.months >= 2 ? 'Se fosse una serie TV, avrebbe già il rinnovo.' : undefined}
          note={<>
            {frequent.source === 'series' ? 'Registrazioni della stessa serie.' : 'Registrazioni con la stessa descrizione e categoria.'}
            {' '}Solo spese già avvenute, al netto di quote altrui e rimborsi.
          </>}>
          <div className="wrapped-ticket">
            <div className="wrapped-ticket-head">
              <h3 className="wrapped-story-name"><span aria-hidden="true">{frequent.categoryIcon}</span> {frequent.description}</h3>
              <Big head={nf.format(frequent.count)} size={102} tone="gold" />
              <p className="wrapped-ticket-status">registrazioni in {monthCount(frequent.months)}</p>
            </div>
            <MetricStrip metrics={[
              ['Totale', formatCurrency(frequent.total)],
              ['Media per spesa', formatCurrency(frequent.average)],
            ]} />
            <span className="wrapped-ticket-code" aria-hidden="true" />
          </div>
        </Story>
      );
    }

    case 'topCategory': {
      const top = w.categories[0];
      if (!top) return null;
      const area = w.macroAreas.find(macro => macro.id !== null && macro.categoryIds.includes(top.id));
      return (
        <Story id={id} label="Categoria numero uno"
          punch={`Il ${Math.round(top.share * 100)}% delle uscite, in una categoria.`}
          note={(area || w.categories.length === 1 || w.hasPlanned) && <>
            {area && <>Fa parte di {area.label}. </>}
            {w.categories.length === 1 && 'È l’unica categoria in cui risultano uscite. '}
            {w.hasPlanned && 'Le cifre comprendono le uscite in programma.'}
          </>}>
          <div className="wrapped-category-lead" style={{ '--wrapped-category': top.color } as CSSProperties}>
            <span className="wrapped-category-icon" aria-hidden="true">{top.icon}</span>
            <div>
              <h3 className="wrapped-story-name">{top.label}</h3>
              <Amount value={top.total} size={52} tone="gold" />
            </div>
          </div>
          <CategoryRanks w={w} />
        </Story>
      );
    }

    case 'peakMonth': {
      const peak = w.peakMonth;
      const light = w.lightestMonth;
      if (!peak || !light) return null;
      const punch = peak.expense === light.expense ? 'I mesi con uscite hanno lo stesso totale.'
        : !w.hasPlanned && peak.expense >= 2 * light.expense
          ? 'Sul calendario, un mese come gli altri. Sul conto, un capitolo a parte.'
          : undefined;
      return (
        <Story id={id} label="Il mese più caro"
          punch={punch}
          note={(peak.expense !== light.expense || w.hasPlanned) && <>
            {peak.expense !== light.expense && <>Tra i mesi con uscite, il più leggero è {light.label.toLowerCase()}, con {formatCurrency(light.expense)}. </>}
            {w.hasPlanned && 'Le cifre comprendono le uscite in programma.'}
          </>}>
          <div className="wrapped-peak-lead">
            <h3 className="wrapped-story-name">{peak.label}</h3>
            <Amount value={peak.expense} size={66} />
          </div>
          <MonthHistogram w={w} />
        </Story>
      );
    }

    case 'savingsRate': {
      const rate = w.savingsRate ?? 0;
      const [head, tail] = splitPercent(rate);
      const kept = Math.round(rate * 100);
      const punch = rate > 0 && kept > 0
        ? `Per ogni 100 € di entrate, il flusso netto è di circa ${nf.format(kept)} €.`
        : rate < 0 ? 'Il flusso netto del periodo è negativo.' : 'Il flusso netto è vicino al pareggio.';
      return (
        <Story id={id} label="Tasso di risparmio" punch={punch}
          note={<>
            {formatCurrency(w.saved)} di flusso netto su {formatCurrency(w.incomeTotal)} di entrate.
            {w.hasPlanned && ' Il calcolo comprende il programmato.'}
          </>}>
          <div className="wrapped-savings-hero">
            <Big head={head} tail={tail} size={126} tone={rate < 0 ? 'red' : 'gold'} />
            {rate > 0 && rate <= 1 && <span className="wrapped-savings-track" aria-hidden="true"><i style={{ width: shareWidth(rate) }} /></span>}
          </div>
        </Story>
      );
    }

    case 'invested': {
      const everyMonth = w.investedMonths === w.monthsCovered;
      const punch = everyMonth && !w.hasPlanned && w.monthsCovered >= 3
        ? 'Versamenti netti positivi ogni mese. Il colpo di scena era la regolarità.'
        : everyMonth ? 'Versamenti netti positivi in tutti i mesi del periodo.' : undefined;
      return (
        <Story id={id} label="Investito nell’anno"
          punch={punch}
          note={(w.investedShareOfIncome !== null || w.hasPlanned) && <>
            {w.investedShareOfIncome !== null && <>I versamenti netti equivalgono al {Math.round(w.investedShareOfIncome * 100)}% delle entrate. </>}
            {w.hasPlanned && 'Il totale comprende i movimenti in programma.'}
          </>}>
          <div className="wrapped-invest-hero">
            <Big head={formatEuroRound(w.investedTotal)} size={94} tone="gold" />
            <p className="wrapped-invest-cadence">
              {formatEuroRound(w.investedTotal / w.monthsCovered)} al mese in media · {w.investedMonths} su {monthCount(w.monthsCovered)} con versamenti netti positivi
            </p>
          </div>
          <InvestedGrid w={w} />
        </Story>
      );
    }

    case 'netWorth': {
      if (w.netWorthStart === null || w.netWorthEnd === null || w.netWorthDelta === null || w.netWorthSeries.length < 2) return null;
      const delta = w.netWorthDelta;
      return (
        <Story id={id} label="Patrimonio netto"
          punch={delta > 0 ? 'Il patrimonio netto è cresciuto.' : delta < 0 ? 'Il patrimonio netto è diminuito.' : 'Il patrimonio netto è stabile tra inizio e fine periodo.'}
          note={<>
            {delta > 0 ? '+' : delta < 0 ? '−' : ''}{formatEuroRound(Math.abs(delta))} in {monthCount(w.monthsCovered)}.
            {w.hasPlanned && ' La serie tiene conto dei movimenti in programma.'}
          </>}>
          <NetWorthChart values={w.netWorthSeries} />
          <div className="wrapped-worth-totals">
            <div className="wrapped-worth-start"><span>Inizio periodo</span><strong>{formatEuroRound(w.netWorthStart)}</strong></div>
            <div className="wrapped-worth-end"><span>Fine periodo</span><Big head={formatEuroRound(w.netWorthEnd)} size={76} /></div>
          </div>
          {w.netWorthDeltaPct !== null && (
            <span className={`wrapped-income-badge${delta < 0 ? ' wrapped-income-badge--negative' : delta === 0 ? ' wrapped-income-badge--neutral' : ''}`}>
              {splitPercent(w.netWorthDeltaPct, true).join('')}
            </span>
          )}
        </Story>
      );
    }

    case 'streak': {
      const first = w.months[w.months.length - w.savingStreak];
      if (!first) return null;
      return (
        <Story id={id} label="Mesi in attivo, di fila"
          punch={`Da ${first.label.toLowerCase()}, il flusso netto mensile ${w.hasPlanned ? 'risulta' : 'è stato'} sempre positivo.`}
          note={<>Su {monthCount(w.monthsCovered)} raccontati.{w.hasPlanned && ' Il mese finale comprende anche i movimenti in programma.'}</>}>
          <StreakCalendar w={w} />
        </Story>
      );
    }

    case 'largest': {
      const largest = w.largest;
      if (!largest) return null;
      const peak = w.peakMonth;
      const inPeak = peak && largest.date.slice(0, 7) === peak.key;
      return (
        <Story id={id} label={largest.planned ? 'La spesa più grande (già in programma)' : 'La spesa più grande'}
          punch={inPeak ? `È la voce più alta del mese di ${peak.label.toLowerCase()}.` : undefined}
          note={<>
            {w.expenseTotal > 0 && <>Vale il {Math.round((largest.amount / w.expenseTotal) * 100)}% delle uscite dell’anno. </>}
            È la quota a tuo carico, al netto di condivisioni e rimborsi.
            {largest.planned ? ' Questa spesa è ancora in programma.' : w.hasPlanned ? ' Il totale comprende anche le uscite in programma.' : ''}
          </>}>
          <div className="wrapped-largest-card" style={{ '--wrapped-category': largest.categoryColor } as CSSProperties}>
            <div className="wrapped-largest-glance">
              <span className="wrapped-category-icon" aria-hidden="true">{largest.categoryIcon}</span>
              <h3 className="wrapped-story-name">{largest.description}</h3>
            </div>
            <Amount value={largest.amount} size={86} />
            <p className="wrapped-largest-meta">
              <span>{largest.categoryLabel}</span>
              <time dateTime={largest.date}>{new Date(`${largest.date}T00:00:00`).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })}</time>
              <span>{largest.accountLabel}</span>
            </p>
          </div>
        </Story>
      );
    }

    case 'count': {
      const daysBetween = Math.round(1 / Math.max(w.txPerDay, 0.0001));
      const cadence = w.txPerDay >= 1
        ? `Circa ${nf.format(Math.round(w.txPerDay * 10) / 10)} al giorno`
        : `Circa uno ogni ${nf.format(daysBetween)} ${daysBetween === 1 ? 'giorno' : 'giorni'}`;
      return (
        <Story id={id} label={w.hasPlanned ? 'Movimenti del periodo' : 'Movimenti registrati'}
          punch={w.realizedCount >= 100 ? 'A questo punto il tuo conto ha materiale per una biografia.' : undefined}
          note={plannedNote(w)}>
          <div className="wrapped-count-hero">
            <Big head={nf.format(w.txCount)} size={140} />
            <p className="wrapped-count-cadence">{cadence}</p>
          </div>
          <CountRhythm w={w} />
        </Story>
      );
    }

    case 'vsPrev': {
      const comparison = w.vsPrevYear;
      if (!comparison) return null;
      const { expensePct, savedPct } = comparison;
      const income = w.incomeComparison;
      const expenseChange = expensePct === null ? null : splitPercent(expensePct, true);
      const savedChange = savedPct === null ? null : splitPercent(savedPct, true);
      return (
        <Story id={id} label={`${w.year} e ${w.year - 1}`} punch={comparisonPunch(comparison)}
          note={<>
            {w.monthsCovered === 1 ? 'Lo stesso mese a confronto.' : `Gli stessi ${monthCount(w.monthsCovered)} a confronto.`}
            {w.hasPlanned && ` Il ${w.year} comprende i movimenti in programma.`}
            {(expensePct ?? 0) > 0 && income && income.delta > 0 && <>
              {' '}Nel confronto dedicato agli incassi, le entrate sono cresciute. {incomeComparisonPeriodText(income)}
            </>}
          </>}>
          <div className="wrapped-compare-grid">
            {expenseChange && expensePct !== null && (
              <div className="wrapped-compare-cell">
                <Big head={expenseChange[0]} tail={expenseChange[1]} size={68}
                  tone={expensePct < 0 ? 'green' : expensePct > 0 ? 'red' : undefined} />
                <span>Uscite</span>
              </div>
            )}
            {savedChange && savedPct !== null && (
              <div className="wrapped-compare-cell">
                <Big head={savedChange[0]} tail={savedChange[1]} size={68}
                  tone={savedPct > 0 ? 'green' : savedPct < 0 ? 'red' : undefined} />
                <span>Flusso netto</span>
              </div>
            )}
          </div>
        </Story>
      );
    }
  }
}
