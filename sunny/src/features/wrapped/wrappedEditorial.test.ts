import { describe, expect, it } from 'vitest';
import type { CategoryDef, MacroCategoryDef, Transaction } from '../../types';
import { buildWrappedEditorial } from './wrappedEditorial';
import { buildYearWrapped } from './yearWrapped';

const todayISO = '2026-12-03';
const macroCategories: MacroCategoryDef[] = [{ id: 'm', label: 'Quotidiano', icon: '', color: '#000' }];
const getCat = (id: string): CategoryDef => ({ id, label: id, icon: '', color: '#000', kind: 'expense', macroCategoryId: 'm' });
const getAcc = (id: string) => ({ id, label: id, icon: '', color: '#000' });
const tx = (id: string, date: string, props: Partial<Transaction> = {}): Transaction => ({
  id, date, type: 'expense', amount: 10, category: 'Bar', account: 'Conto', description: 'Caffè', ...props,
});
function build(transactions: Transaction[], enableInvestments = true) {
  const wrapped = buildYearWrapped({ transactions, todayISO, getCat, getAcc, macroCategories, year: 2026 });
  return buildWrappedEditorial(wrapped, transactions, todayISO, getCat, getAcc, macroCategories, enableInvestments);
}

describe('racconto del Wrapped', () => {
  it('usa la competenza netta e collega macroarea, categoria, spesa e ricorrenza', () => {
    const model = build([
      tx('b', '2026-02-02', { description: '  CAFFÈ ', amount: 35, shared: 5, refundedTotal: 7 }),
      tx('a', '2026-01-03'),
      tx('refunded', '2026-01-01', { refundedTotal: 10 }),
      tx('projected', '2026-02-04', { projected: true, amount: 200 }),
      tx('planned', '2026-12-20', { amount: 300 }),
    ]);
    expect(model.expenses.map(row => row.id)).toEqual(['a', 'b']);
    expect(model.expenseRanking.map(row => row.amount)).toEqual([23, 10]);
    expect(model.expenseTotal).toBe(33);
    expect(model.categories[0]).toMatchObject({ id: 'Bar', total: 33 });
    expect(model.macroAreas[0]).toMatchObject({ id: 'm', total: 33, categoryIds: ['Bar'] });
    expect(model.recurring[0]).toMatchObject({ count: 2, total: 33, transactionIds: ['b', 'a'] });
  });

  it('include il mese aperto nel totale ricevuto e lo esclude dalla classifica mensile', () => {
    const model = build([
      tx('salary', '2026-10-15', { type: 'income', amount: 2200 }),
      tx('bonus', '2026-11-15', { type: 'income', amount: 3000 }),
      tx('december', '2026-12-01', { type: 'income', amount: 6000 }),
      tx('refund', '2026-11-15', { type: 'refund', amount: 250 }),
      tx('future', '2026-12-29', { type: 'income', amount: 4000 }),
    ]);
    expect(model.incomeTotal).toBe(11200);
    expect(model.incomeRanking.map(month => [month.month, month.income, month.incomeRows[0].id])).toEqual([
      [11, 3000, 'bonus'], [10, 2200, 'salary'],
    ]);
  });

  it('separa versamenti e prelievi anche quando il netto è negativo', () => {
    const transactions = [
      tx('in', '2026-05-01', { type: 'investment', amount: 130, tfr: 30 }),
      tx('out', '2026-05-02', { type: 'investment', amount: 160, direction: 'out' }),
      tx('future', '2026-12-31', { type: 'investment', amount: 200 }),
    ];
    expect(build(transactions).investment).toEqual({ net: -30, deposits: 130, withdrawals: 160, activeMonths: 1 });
    expect(build(transactions).months[4]).toMatchObject({ invest: -30, deposits: 130, withdrawals: 160 });
    expect(build(transactions, false).investment).toBeNull();
  });
});
