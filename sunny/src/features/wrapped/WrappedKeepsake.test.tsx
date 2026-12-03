import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Transaction } from '../../types';
import { WrappedSummary } from './WrappedSummary';
import { buildWrappedKeepsake } from './wrappedKeepsake';
import { buildYearWrapped } from './yearWrapped';

function wrappedWithPersonalDetails(todayISO = '2026-12-23') {
  const expenses: Transaction[] = [1, 2, 3].map(month => ({
    id: `expense-${month}`,
    description: 'Descrizione riservata',
    date: `2026-0${month}-03`,
    type: 'expense',
    amount: 137.5,
    category: 'private-category',
    account: 'private-account',
  }));
  const transactions: Transaction[] = [
    ...expenses,
    { ...expenses[0], id: 'income', type: 'income', amount: 900 },
    { ...expenses[0], id: 'invest', type: 'investment', amount: 20 },
    { ...expenses[0], id: 'future', date: '2026-12-29', amount: 2 },
  ];

  return buildYearWrapped({
    year: 2026,
    todayISO,
    transactions,
    getCat: id => ({ id, label: 'Categoria riservata', kind: 'expense', icon: '', color: '#888888' }),
    getAcc: id => ({ id, label: 'Conto riservato', icon: '', color: '#888888' }),
  });
}

describe('La scheda finale di Sunny Wrapped', () => {
  it('mostra solo indicatori aggregati nell’anteprima iniziale', () => {
    const w = wrappedWithPersonalDetails();
    const summary = renderToStaticMarkup(
      <WrappedSummary w={w} onGoal={() => {}} />,
    );
    const preview = summary.match(/<figure[^>]*>.*?<\/figure>/)?.[0] ?? '';

    expect(preview).toContain('Movimenti');
    expect(preview).toContain('Include il programmato');
    expect(preview).not.toContain('€');
    expect(preview).not.toContain('riservat');
    expect(summary).toContain('Descrizione riservata');
  });

  it('esporta soltanto due importi aggregati con il consenso esplicito', () => {
    const w = wrappedWithPersonalDetails();
    expect(buildWrappedKeepsake(w, { showAmounts: true, featured: 'frequentExpense' })).toEqual({
      year: 2026,
      metrics: [
        { label: 'Movimenti', value: '6' },
        { label: 'Volte per la stessa voce', value: '3' },
        { label: 'Uscite', value: '414,50\u00a0€' },
        { label: 'Flusso netto', value: '465,50\u00a0€' },
      ],
      note: 'Include il programmato',
    });
  });

  it('distingue un periodo parziale e il programmato nel file', () => {
    expect(buildWrappedKeepsake(wrappedWithPersonalDetails('2026-03-02')).note)
      .toBe('Gennaio–marzo · Include il programmato');
  });

  it('usa i mesi con movimenti al posto dei dettagli di un capitolo con importi', () => {
    const data = buildWrappedKeepsake(wrappedWithPersonalDetails(), { featured: 'largest' });
    expect(data.metrics).toEqual([
      { label: 'Movimenti', value: '6' },
      { label: 'Mesi con movimenti', value: '4' },
    ]);
  });

  it('nasconde il dato investito quando la funzione è disattivata', () => {
    const w = wrappedWithPersonalDetails();

    expect(renderToStaticMarkup(<WrappedSummary w={w} onGoal={() => {}} />))
      .toContain('>Investito<');
    expect(renderToStaticMarkup(<WrappedSummary w={w} onGoal={() => {}} enableInvestments={false} />))
      .not.toContain('>Investito<');
  });
});
