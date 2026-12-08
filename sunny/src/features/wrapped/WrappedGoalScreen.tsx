import { useState } from 'react';
import { formatEuroRound } from '../../utils';
import type { YearWrapped } from './yearWrapped';

interface Props {
  w: YearWrapped;
  savedTarget?: number;
  onSave: (monthly: number) => Promise<unknown>;
  onClose: () => void;
}

export function WrappedGoalScreen({ w, savedTarget, onSave, onClose }: Props) {
  const [selection, setSelection] = useState<number>();
  const [confirmation, setConfirmation] = useState<number>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const targetYear = w.year + 1;
  const amount = selection ?? savedTarget ?? w.goal.suggested;
  const saved = confirmation === amount || (selection === undefined && savedTarget !== undefined);

  async function confirm() {
    setSaving(true);
    setError('');
    try {
      await onSave(amount);
      setConfirmation(amount);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Impossibile salvare l’obiettivo. Riprova.');
    } finally {
      setSaving(false);
    }
  }

  return <>
    <p className="we-kicker">Obiettivo {targetYear}</p>
    <h2 data-heading tabIndex={-1}>Quanto vuoi mettere da parte?</h2>
    <p className="we-lede">Un promemoria per il te del futuro. Ce lo rileggiamo nel Wrapped {targetYear}.</p>
    <div className="we-goal-amount">
      <button className="we-circle" type="button" disabled={saving || amount === 0} onClick={() => setSelection(Math.max(0, amount - w.goal.step))}
        aria-label={`Togli ${w.goal.step} euro`}>−</button>
      <div aria-live="polite"><strong>{formatEuroRound(amount)}</strong><small>al mese</small></div>
      <button className="we-circle" type="button" disabled={saving || amount >= 1e9} onClick={() => setSelection(Math.min(1e9, amount + w.goal.step))}
        aria-label={`Aggiungi ${w.goal.step} euro`}>+</button>
    </div>
    <div className="we-goal-options">
      {w.goal.options.map(value => <button key={value} className="we-puck" type="button" aria-pressed={value === amount}
        disabled={saving} onClick={() => setSelection(value)}>{formatEuroRound(value)}</button>)}
    </div>
    <p className="we-caption">{formatEuroRound(amount * 12)} in un anno. L’obiettivo entra anche nel Piano di gennaio {targetYear}.</p>
    {error && <p role="alert">{error}</p>}
    {saved
      ? <p className="we-lede" role="status">Obiettivo impostato. Il te del {targetYear} è avvisato.</p>
      : <button className="we-puck we-primary-action" type="button" disabled={saving} onClick={confirm}>{saving ? 'Salvataggio…' : 'Imposta obiettivo'}</button>}
    <button className="we-text-button" type="button" disabled={saving} onClick={onClose}>{saved ? 'Torna alla home' : 'Non ora'}</button>
  </>;
}
