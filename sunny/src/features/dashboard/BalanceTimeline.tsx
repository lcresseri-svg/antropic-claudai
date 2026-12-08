import { useId, useRef, useState } from 'react';
const currency = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', useGrouping: true });

export const timelinePeriods = [
  ['7d', '7G'], ['1m', '1M'], ['3m', '3M'], ['1y', '1A'],
] as const;
export const wealthTimelinePeriods = [['1m', '1M'], ['3m', '3M'], ['6m', '6M'], ['1y', '1A']] as const;
export type TimelinePeriod = typeof timelinePeriods[number][0] | typeof wealthTimelinePeriods[number][0];
export interface TimelinePoint { date: string; value: number }

const dateLabel = (date: string, full = false) => new Date(date + 'T12:00:00').toLocaleDateString('it-IT', {
  day: 'numeric', month: full ? 'long' : 'short', year: full ? 'numeric' : undefined,
});

export function BalanceTimeline({ title, points, period, onPeriodChange, note, options = timelinePeriods }: {
  title: string;
  points: TimelinePoint[];
  period: TimelinePeriod;
  onPeriodChange: (period: TimelinePeriod) => void;
  note?: string;
  options?: readonly (readonly [TimelinePeriod, string])[];
}) {
  const gradient = useId();
  const [selected, setSelected] = useState<number | null>(null);
  const pointer = useRef<number | null>(null);
  const last = points.length - 1;
  const index = Math.min(selected ?? last, last);
  const point = points[index];
  const values = points.map(item => item.value);
  const min = Math.min(...values);
  const span = Math.max(...values) - min;
  const start = Date.parse(points[0]?.date);
  const elapsed = Date.parse(points[last]?.date) - start;
  const coordinates = points.map(item => ({
    x: elapsed > 0 ? 6 + 388 * (Date.parse(item.date) - start) / elapsed : 394,
    y: span > 0 ? 110 - 96 * (item.value - min) / span : 62,
  }));
  const first = coordinates[0];
  const slopes = coordinates.slice(1).map(({ x, y }, i) => (y - coordinates[i].y) / (x - coordinates[i].x));
  const tangents = coordinates.map((_, i) => {
    const before = slopes[i - 1];
    const after = slopes[i];
    if (before === undefined) return after ?? 0;
    if (after === undefined) return before;
    return before * after > 0 ? 2 * before * after / (before + after) : 0;
  });
  const line = first ? `M${first.x} ${first.y} ` + coordinates.slice(1).map(({ x, y }, i) => {
    const previous = coordinates[i];
    const width = (x - previous.x) / 3;
    return `C${previous.x + width} ${previous.y + width * tangents[i]} ${x - width} ${y - width * tangents[i + 1]} ${x} ${y}`;
  }).join(' ') : '';
  const current = coordinates[index];

  return <section className="sunny-timeline" aria-label={title}>
    <h2>{title}</h2>
    <p className="sunny-balance balance-num">{point ? currency.format(point.value) : '—'}</p>
    {point && <p className="sunny-caption">{dateLabel(point.date, selected !== null)}{selected === null ? ' · oggi' : ''}</p>}
    {last > 0 ? <>
      <div className="sunny-plot" role="slider" tabIndex={0} aria-label={`Storico: ${title}`}
        aria-valuemin={1} aria-valuemax={points.length} aria-valuenow={index + 1}
        aria-valuetext={`${dateLabel(point.date, true)}, ${currency.format(point.value)}`}
        onPointerDown={event => {
          pointer.current = event.pointerId;
          event.currentTarget.setPointerCapture(event.pointerId);
          const box = event.currentTarget.getBoundingClientRect();
          const x = (event.clientX - box.left) * 400 / box.width;
          setSelected(coordinates.reduce((best, sample, i) => Math.abs(sample.x - x) < Math.abs(coordinates[best].x - x) ? i : best, 0));
        }}
        onPointerMove={event => {
          if (pointer.current !== event.pointerId) return;
          const box = event.currentTarget.getBoundingClientRect();
          const x = (event.clientX - box.left) * 400 / box.width;
          setSelected(coordinates.reduce((best, sample, i) => Math.abs(sample.x - x) < Math.abs(coordinates[best].x - x) ? i : best, 0));
        }}
        onLostPointerCapture={() => { pointer.current = null; }}
        onPointerCancel={() => { pointer.current = null; setSelected(null); }}
        onKeyDown={event => {
          const indices: Record<string, number | null> = {
            ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1,
            Home: 0, End: last, Escape: null,
          };
          if (!(event.key in indices)) return;
          event.preventDefault();
          const next = indices[event.key];
          setSelected(next === null ? null : Math.max(0, Math.min(last, next)));
        }}>
        <svg viewBox="0 0 400 126" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id={gradient} x2="0" y2="1"><stop stopColor="currentColor" stopOpacity=".23"/><stop offset="1" stopColor="currentColor" stopOpacity="0"/></linearGradient></defs>
          <path d={`${line} L394 126 H6 Z`} fill={`url(#${gradient})`}/>
          <path d={line} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
          {selected !== null && <path d={`M${current.x} 0V126`} stroke="currentColor" strokeOpacity=".35" strokeDasharray="3 4"/>}
          <circle cx={current.x} cy={current.y} r="4" fill="currentColor"/>
        </svg>
      </div>
      <div className="sunny-chart-axis">{[0, ...(last > 2 ? [Math.floor(last / 2)] : []), last].map(i => <span key={i}>{dateLabel(points[i].date)}</span>)}</div>
    </> : <p className="sunny-chart-empty">Storico non disponibile per questo periodo.</p>}
    <div className="sunny-chart-controls">
      <div role="group" aria-label="Periodo del grafico">
        {options.map(([value, label]) => <button key={value} type="button" aria-pressed={period === value} onClick={() => {
          setSelected(null);
          onPeriodChange(value);
        }}>{label}</button>)}
      </div>
      {selected !== null && <button type="button" onClick={() => setSelected(null)}>Torna a oggi</button>}
    </div>
    {note && <p className="sunny-caption">{note}</p>}
  </section>;
}
