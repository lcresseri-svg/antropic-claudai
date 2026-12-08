import { PlanDialog } from '../budget/PlanDialog';
import { useSettings } from '../../shared/providers/settings';
import { isPending } from '../../shared/recurrence';
import { useTodayRomeISO } from '../../shared/hooks/useTodayRomeISO';
import { refundsFor, summarizeRefunds } from '../../shared/refunds';
import { Transaction, TYPE_META, ownShare } from '../../types';
import { formatCurrency, formatDateFull } from '../../utils';

export function MovementDetail({ movement, transactions, onClose, onEdit, onRefund }: {
  movement: Transaction;
  transactions: Transaction[];
  onClose: () => void;
  onEdit: () => void;
  onRefund: () => void;
}) {
  const { getAcc, getCat } = useSettings();
  const today = useTodayRomeISO();
  const { type, account, toAccount, category, date, description } = movement;
  const expense = type === 'expense';
  const title = description || TYPE_META[type].label;
  const amount = expense ? -ownShare(movement) : movement.amount;
  const fields = [['Tipo', TYPE_META[type].label], ['Data', formatDateFull(date)]];
  if (account) fields.push([toAccount ? 'Da' : 'Conto', getAcc(account).label]);
  if (toAccount) fields.push(['A', getAcc(toAccount).label]);
  if (category && type !== 'transfer') {
    const definition = getCat(category);
    fields.push(['Categoria', `${definition.icon} ${definition.label}`.trim()]);
  }
  if (movement.notes) fields.push(['Note', movement.notes]);
  const canRefund = expense && !isPending(movement, today) &&
    summarizeRefunds(movement, refundsFor(transactions, movement.id)).remaining > 0;
  return <PlanDialog title={title} onClose={onClose}>
    <p className="sunny-balance balance-num">{formatCurrency(amount, { sign: type === 'refund' || type === 'income' })}</p>
    <dl className="plan-arithmetic">{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <div className="plan-button-row">
      <button type="button" onClick={onEdit}>Modifica</button>
      {canRefund && <button type="button" onClick={onRefund}>Registra storno</button>}
    </div>
  </PlanDialog>;
}
