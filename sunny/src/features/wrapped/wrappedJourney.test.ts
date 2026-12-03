import { describe, expect, it } from 'vitest';
import type { CategoryDef, Transaction } from '../../types';
import { buildWrappedJourney } from './wrappedJourney';
import { buildWrappedQuiz } from './wrappedQuiz';
import { buildYearWrapped, type YearWrappedInput } from './yearWrapped';

const categories: Record<string, CategoryDef> = {
  rent: { id: 'rent', label: 'Affitto', icon: '🏠', color: '#888888', kind: 'expense', macroCategoryId: 'home' },
  bills: { id: 'bills', label: 'Bollette', icon: '💡', color: '#888888', kind: 'expense', macroCategoryId: 'home' },
  food: { id: 'food', label: 'Pranzo', icon: '🍝', color: '#888888', kind: 'expense' },
  salary: { id: 'salary', label: 'Stipendio', icon: '💼', color: '#888888', kind: 'income' },
  etf: { id: 'etf', label: 'ETF', icon: '📈', color: '#888888', kind: 'investment' },
};

function tx(date: string, category: string, amount: number, description = ''): Transaction {
  const kind = categories[category].kind;
  const type = kind === 'income' || kind === 'investment' ? kind : 'expense';
  return { id: `${date}-${category}`, date, category, amount, description, type, account: 'bank' };
}

function build(transactions: Transaction[], extra: Partial<YearWrappedInput> = {}) {
  return buildYearWrapped({
    year: 2026, todayISO: '2026-12-31', transactions,
    getCat: id => categories[id],
    getAcc: id => ({ id, label: 'Banca', icon: '🏦', color: '#888888' }),
    macroCategories: [{ id: 'home', label: 'Casa e vita', icon: '🏡', color: '#888888' }],
    ...extra,
  });
}

describe('quiz del Wrapped', () => {
  it('propone tre categorie realmente presenti e conserva il contesto delle uscite in programma', () => {
    const w = build([
      tx('2026-08-03', 'food', 50), tx('2026-09-04', 'bills', 200), tx('2026-12-30', 'rent', 950),
    ], { todayISO: '2026-12-22' });
    const quiz = buildWrappedQuiz('topCategory', w);
    expect(quiz?.correct).toBe('Affitto');
    expect(quiz?.choices).toHaveLength(3);
    expect(quiz?.choices).toEqual(expect.arrayContaining(['Affitto', 'Bollette', 'Pranzo']));
    expect(quiz?.context).toContain('in programma');
  });

  it('evita un quiz su primati a pari merito', () => {
    const w = build([tx('2026-01-03', 'rent', 100), tx('2026-02-04', 'bills', 100), tx('2026-03-05', 'food', 50)]);
    expect(buildWrappedQuiz('topCategory', w)).toBeNull();
    expect(buildWrappedQuiz('peakMonth', w)).toBeNull();
  });
});

describe('il racconto del Wrapped', () => {
  it('apre con la striscia di risparmio di un anno ricco e racconta ogni storia disponibile una sola volta', () => {
    const transactions = Array.from({ length: 12 }, (_, i) => {
      const month = String(i + 1).padStart(2, '0');
      return [
        tx(`2026-${month}-01`, 'salary', 1400),
        tx(`2026-${month}-02`, 'rent', 500),
        tx(`2026-${month}-03`, 'bills', 90 + i),
        tx(`2026-${month}-04`, 'food', 30, 'Caffè'),
        tx(`2026-${month}-05`, 'etf', 100),
        tx(`2025-${month}-01`, 'salary', 1300),
        tx(`2025-${month}-02`, 'rent', 650),
      ];
    }).flat();
    const w = build(transactions, { netWorth: [
      { date: '2026-01-01', total: 10_000 }, { date: '2026-06-01', total: 12_000 },
      { date: '2026-12-31', total: 14_000 },
    ] });
    const journey = buildWrappedJourney(w, true);
    const ids = journey.steps.map(step => step.id);

    expect(journey.featured).toBe('streak');
    expect(journey.headline).toContain('mesi in positivo');
    expect(journey.headline).not.toContain('12 mesi');
    expect(ids.slice(0, 2)).toEqual(['cover', 'streak']);
    expect(ids).toHaveLength(14);
    expect(ids).toEqual(expect.arrayContaining([...w.stories, 'count']));
    expect(ids.indexOf('expense')).toBeLessThan(ids.indexOf('macroAreas'));
    expect(ids.indexOf('macroAreas')).toBeLessThan(ids.indexOf('topCategory'));
    expect(ids.indexOf('income')).toBeLessThan(ids.indexOf('count'));
    expect(ids.indexOf('count')).toBeLessThan(ids.indexOf('peakMonth'));
    expect(ids[ids.length - 1]).toBe('vsPrev');

    const seconds = journey.steps.reduce((total, step) => total + step.readingSeconds, 0);
    expect(seconds).toBeGreaterThanOrEqual(180);
    expect(seconds).toBeLessThanOrEqual(240);
    expect(new Set(journey.steps.map(step => step.readingSeconds)).size).toBeGreaterThan(1);
    expect(journey.durationLabel).toBe('circa 4 min di lettura');
  });

  it('porta in apertura una vera abitudine anche quando ci sono spese programmate', () => {
    const w = build([
      tx('2026-01-03', 'food', 4, 'Caffè'),
      tx('2026-02-03', 'food', 4, 'Caffè'),
      tx('2026-03-03', 'food', 4, 'Caffè'),
      tx('2026-12-31', 'rent', 2000, 'Affitto'),
    ], { todayISO: '2026-12-20' });
    const journey = buildWrappedJourney(w, true);

    expect(journey.featured).toBe('frequentExpense');
    expect(journey.headline).toContain('Caffè');
    expect(journey.headline).not.toMatch(/\d+ volte/);
    expect(journey.steps[1].id).toBe('frequentExpense');
    expect(journey.steps.some(step => step.id === 'count')).toBe(true);
  });

  it('sceglie una macrocategoria dominante costruita su più categorie', () => {
    const w = build([
      tx('2026-01-01', 'rent', 425),
      tx('2026-02-01', 'rent', 425),
      tx('2026-02-02', 'bills', 450),
      tx('2026-03-02', 'food', 125),
      tx('2026-03-03', 'food', 125),
    ]);
    const journey = buildWrappedJourney(w, true);

    expect(journey.featured).toBe('macroAreas');
    expect(journey.headline).toContain('Casa e vita');
  });

  it('sceglie un confronto significativo tra entrate già incassate', () => {
    const w = build(['01', '02', '03'].flatMap(month => [
      tx(`2025-${month}-01`, 'salary', 1000), tx(`2026-${month}-01`, 'salary', 1500),
    ]));
    const journey = buildWrappedJourney(w, true);

    expect(journey.featured).toBe('income');
    expect(journey.headline).toContain('incassi');
    expect(journey.headline).not.toContain('%');
    expect(journey.steps[1].id).toBe('income');
  });

  it('mantiene il confronto tra anni nel percorso anche se la diversa copertura dei dati lo rende debole per l’apertura', () => {
    const w = build([
      tx('2025-01-03', 'rent', 2_000),
      tx('2026-01-03', 'rent', 400), tx('2026-02-03', 'rent', 400), tx('2026-03-03', 'rent', 400),
    ]);
    const journey = buildWrappedJourney(w, true);

    expect(journey.featured).toBeNull();
    expect(journey.steps.some(step => step.id === 'vsPrev')).toBe(true);
  });

  it('esclude gli investimenti dal racconto e dal titolo quando la funzione è disattivata', () => {
    const w = build(['01', '02', '03', '04', '05', '06'].map(month => tx(`2026-${month}-01`, 'etf', 100)));

    expect(buildWrappedJourney(w, true).featured).toBe('invested');
    const journey = buildWrappedJourney(w, false);
    expect(journey.featured).toBeNull();
    expect(journey.steps.map(step => step.id)).toEqual(['cover', 'count']);
    expect(journey.durationLabel).toBe('circa 30 s di lettura');
  });

  it('mantiene una striscia che comprende il programmato nel racconto senza usarla come apertura', () => {
    const w = build([
      tx('2026-10-25', 'salary', 1000), tx('2026-11-25', 'salary', 1000),
      tx('2026-12-25', 'salary', 1000),
    ], { todayISO: '2026-12-20' });
    const journey = buildWrappedJourney(w, true);

    expect(journey.featured).toBeNull();
    expect(journey.steps.some(step => step.id === 'streak')).toBe(true);
  });

  it('lascia i rapporti oltre il 100% nel capitolo dedicato quando il capitale rientrato gonfia il flusso netto', () => {
    const w = build([
      ...['01', '02', '03'].map(month => tx(`2026-${month}-01`, 'salary', 100)),
      { ...tx('2026-04-01', 'etf', 300), direction: 'out' },
    ]);
    const journey = buildWrappedJourney(w, true);

    expect(w.savingsRate).toBe(2);
    expect(journey.featured).toBeNull();
    expect(journey.steps.some(step => step.id === 'savingsRate')).toBe(true);
  });

  it('racconta un anno con una sola spesa senza un titolo che la presenti come una tendenza', () => {
    const journey = buildWrappedJourney(build([tx('2026-03-12', 'rent', 800)]), true);

    expect(journey.featured).toBeNull();
    expect(journey.headline).toBeTruthy();
    expect(journey.steps.map(step => step.id)).toEqual(['cover', 'expense', 'topCategory', 'largest', 'count']);
  });

  it('non avvia alcuna storia in un anno senza movimenti', () => {
    const journey = buildWrappedJourney(build([]), true);

    expect(journey.steps).toEqual([]);
    expect(journey.featured).toBeNull();
    expect(journey.durationLabel).toBe('');
  });
});
