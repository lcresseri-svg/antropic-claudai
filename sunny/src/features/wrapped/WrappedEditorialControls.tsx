import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { formatCurrency } from '../../utils';
import type { WrappedEditorialMonth, WrappedMovement } from './wrappedEditorial';

export const wrappedDate = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString('it-IT', {
  day: 'numeric', month: 'long', timeZone: 'UTC',
});
export const times = (count: number) => `${count} ${count === 1 ? 'volta' : 'volte'}`;

export function WrappedReceipt({ row, label }: { row: WrappedMovement; label: string }) {
  return <article className="we-receipt">
    <div><time dateTime={row.date}>{wrappedDate(row.date)}</time><span>{label}</span></div>
    <h3>{row.label}</h3>
    <strong>{formatCurrency(row.amount)}</strong>
    <p>{row.category}</p>
  </article>;
}

export function WrappedReceiptDeck({ rows, onOpen }: { rows: WrappedMovement[]; onOpen: (row: WrappedMovement) => void }) {
  const [index, setIndex] = useState(0);
  const track = useRef<HTMLDivElement>(null);
  const settle = useRef<number>();
  const drag = useRef<{ x: number; left: number; moved: boolean }>();
  useEffect(() => () => window.clearTimeout(settle.current), []);
  const offset = (list: HTMLDivElement, i: number) =>
    (list.children[i] as HTMLElement).offsetLeft - (list.firstElementChild as HTMLElement).offsetLeft;

  function nearest(list: HTMLDivElement) {
    if (list.scrollLeft >= list.scrollWidth - list.clientWidth - 2 && list.scrollLeft > 0) return rows.length - 1;
    return rows.reduce((best, _, i) =>
      Math.abs(list.scrollLeft - offset(list, i)) < Math.abs(list.scrollLeft - offset(list, best)) ? i : best, 0);
  }
  function go(i: number) {
    const list = track.current;
    if (!list || !rows[i]) return;
    window.clearTimeout(settle.current);
    list.scrollTo({ left: offset(list, i), behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    setIndex(i);
  }
  function endDrag(event: PointerEvent<HTMLDivElement>) {
    const list = event.currentTarget;
    if (!drag.current) return;
    const next = nearest(list);
    drag.current = undefined;
    delete list.dataset.dragging;
    go(next);
  }
  return <div data-local-gesture>
    <div ref={track} className="we-deck" tabIndex={0} role="region" aria-label="Scontrini delle spese più costose"
      onScroll={event => {
        const list = event.currentTarget;
        window.clearTimeout(settle.current);
        settle.current = window.setTimeout(() => { if (!drag.current) setIndex(nearest(list)); }, 120);
      }}
      onKeyDown={event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        go(index + (event.key === 'ArrowLeft' ? -1 : 1));
      }}
      onPointerDown={event => {
        if (event.pointerType !== 'mouse' || event.button !== 0) return;
        drag.current = { x: event.clientX, left: event.currentTarget.scrollLeft, moved: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const start = drag.current;
        if (!start || Math.abs(event.clientX - start.x) < 4 && !start.moved) return;
        start.moved = true;
        event.currentTarget.dataset.dragging = '';
        event.currentTarget.scrollLeft = start.left + start.x - event.clientX;
      }}
      onLostPointerCapture={endDrag}
    >{rows.map((row, i) => <WrappedReceipt key={row.id} row={row} label={`N. ${i + 1}`} />)}</div>
    <div className="we-deck-controls">
      <button type="button" className="we-circle" aria-label="Scontrino precedente" disabled={index === 0} onClick={() => go(index - 1)}>‹</button>
      <button type="button" className="we-puck" onClick={() => onOpen(rows[index])}>Apri scontrino <span className="sr-only">in posizione {index + 1}</span></button>
      <button type="button" className="we-circle" aria-label="Scontrino successivo" disabled={index === rows.length - 1} onClick={() => go(index + 1)}>›</button>
    </div>
  </div>;
}

type Metric = 'expense' | 'income' | 'invest';
const metricLabel: Record<Metric, string> = { expense: 'uscite', income: 'entrate', invest: 'versamenti netti' };

export function WrappedTimeline({ months, metric, initial = 0, onIncomeMonth }: {
  months: WrappedEditorialMonth[]; metric: Metric; initial?: number; onIncomeMonth?: (month: WrappedEditorialMonth) => void;
}) {
  const [selection, select] = useState(initial);
  const index = Math.max(0, Math.min(selection, months.length - 1));
  const month = months[index];
  const max = Math.max(1, ...months.map(value => Math.abs(value[metric])));
  if (!month) return null;
  const shown = formatCurrency(month[metric], { sign: metric === 'invest' });
  const count = month.incomeRows.length;
  const annotation = metric === 'invest' ? `${formatCurrency(month.deposits)} versati · ${formatCurrency(month.withdrawals)} prelevati`
    : metric === 'income' ? `${count} ${count === 1 ? 'entrata ricevuta' : 'entrate ricevute'}`
    : month.largestExpense ? `La spesa più alta è stata «${month.largestExpense.label}».` : 'Nessuna spesa registrata.';
  return <div className="we-timeline" data-local-gesture>
    <div className="we-month-view" aria-live="polite"><span>{month.label}</span><strong>{shown}</strong></div>
    <div className="we-plot" style={{ '--month-count': months.length } as CSSProperties}>
      {months.map((point, i) => <span key={point.key} aria-hidden="true" data-picked={i === index || undefined} data-negative={point[metric] < 0 || undefined}>
        <i style={{ height: `${Math.abs(point[metric]) / max * 95}%`, '--i': i } as CSSProperties} />
      </span>)}
      {months.length > 1 && <input type="range" min={0} max={months.length - 1} value={index}
        aria-label={`Scorri i mesi, ${metricLabel[metric]}`} aria-valuetext={`${month.label}, ${shown}`}
        onChange={event => select(event.currentTarget.valueAsNumber)} />}
    </div>
    <div className="we-timeline-ticks" style={{ '--month-count': months.length } as CSSProperties}>
      {months.map((point, i) => <button key={point.key} type="button" aria-label={point.label} aria-pressed={i === index} onClick={() => select(i)}>{point.label.slice(0, 3)}</button>)}
    </div>
    <p className="we-caption">{annotation}</p>
    {onIncomeMonth && count > 0 && <button className="we-puck" type="button" onClick={() => onIncomeMonth(month)}>Vedi le entrate di {month.label.toLowerCase()}</button>}
  </div>;
}

export function WrappedDial({ value, max, onChange }: { value: number; max: number; onChange: (value: number) => void }) {
  const drag = useRef<{ pointerId: number; angle: number | null; position: number; moved: boolean }>();
  const [turning, setTurning] = useState(false);
  const clamp = (amount: number) => Math.max(0, Math.min(max, amount));
  const update = (next: number) => onChange(clamp(Math.round(next)));
  function pointAngle(event: PointerEvent<HTMLDivElement>) {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - left - width / 2;
    const y = top + height / 2 - event.clientY;
    if (Math.hypot(x, y) < width * .19) return null;
    return Math.atan2(x, y) * 180 / Math.PI;
  }
  function turn(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const angle = pointAngle(event);
    const previous = gesture.angle;
    gesture.angle = angle;
    if (angle === null || previous === null) return;
    const delta = (angle - previous + 540) % 360 - 180;
    if (Math.abs(delta) < 1 && !gesture.moved) return;
    gesture.moved = true;
    gesture.position = clamp(gesture.position + delta / 270 * max);
    update(gesture.position);
  }
  function release(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (event.type === 'pointerup' && !gesture.moved && gesture.angle !== null && Math.abs(gesture.angle) <= 135) {
      update((gesture.angle + 135) / 270 * max);
    }
    drag.current = undefined;
    setTurning(false);
  }
  const swept = value / max * 270;
  return <div className="we-dial-block" data-local-gesture>
    <div className="we-dial-controls">
      <button className="we-circle" type="button" aria-label="Diminuisci la stima di uno" disabled={value === 0} onClick={() => update(value - 1)}>−</button>
      <div className="we-dial" data-turning={turning || undefined}
        style={{ '--needle': `${-135 + swept}deg`, '--swept': `${swept}deg` } as CSSProperties}
        onPointerDown={event => {
          if (event.button !== 0 || drag.current) return;
          const angle = pointAngle(event);
          if (angle === null) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { pointerId: event.pointerId, angle, position: value, moved: false };
          setTurning(true);
        }}
        onPointerMove={turn}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}>
        {Array.from({ length: 31 }, (_, i) => <i className="we-dial-mark" key={i} aria-hidden="true" data-marked={i / 30 <= value / max || undefined}
          style={{ '--mark': `${-135 + i * 9}deg` } as CSSProperties} />)}
        <div className="we-dial-needle" aria-hidden="true" />
        <div className="we-dial-face" aria-hidden="true"><strong>{value}</strong><span>volte</span></div>
        <input className="sr-only" type="range" min={0} max={max} value={value}
          aria-label="Stima il numero di volte" aria-valuetext={times(value)} onChange={event => update(event.currentTarget.valueAsNumber)} />
      </div>
      <button className="we-circle" type="button" aria-label="Aumenta la stima di uno" disabled={value === max} onClick={() => update(value + 1)}>+</button>
    </div>
    <div className="we-dial-limits" aria-hidden="true"><span>0</span><span>{max}</span></div>
    <p className="we-caption we-dial-hint">Trascina lungo l’anello, oppure usa + e −.</p>
  </div>;
}
