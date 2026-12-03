// Chiusura del Wrapped: l'obiettivo di risparmio mensile per l'anno prossimo.
//
// Il target viene salvato nel piano di gennaio tramite il normale editor del Piano.
//
// I tre importi proposti partono dalla media davvero risparmiata (calcolata in
// yearWrapped), non da un numero tondo scelto da noi: un obiettivo inventato
// viene disatteso al primo mese e poi ignorato per sempre.
import { useState } from 'react';
import { formatEuroRound } from '../../utils';
import { YearWrapped } from './yearWrapped';

interface Props {
  w: YearWrapped;
  onSave: (monthly: number) => Promise<unknown>;
  onSkip: () => void;
  onClose: () => void;
}

export function WrappedGoalScreen({ w, onSave, onSkip, onClose }: Props) {
  const [amount, setAmount] = useState(w.goal.suggested);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const bump = (delta: number) => setAmount(v => Math.max(0, v + delta));

  const confirm = async () => {
    setSaving(true);
    setError('');
    try {
      await onSave(amount);
      setSaved(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Impossibile salvare l’obiettivo. Riprova.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="wrapped-glow-top min-h-full flex flex-col px-5 pt-5 pb-8">
      <div className="flex items-center justify-between">
        <p className="label-caps text-gold">Obiettivo {w.year + 1}</p>
        <CloseButton onClick={onClose} />
      </div>

      <div className="flex-1 flex flex-col justify-center py-8">
        <h1 className="text-[30px] font-bold text-primary leading-[1.15] tracking-[-0.03em]">
          Quanto vuoi mettere da parte ogni mese?
        </h1>
        <p className="text-[14px] text-secondary leading-relaxed mt-3">
          {w.savedMonthlyAvg > 0
            ? <>Nel {w.year} il flusso netto medio è di {formatEuroRound(w.savedMonthlyAvg)} al mese. Partiamo da lì.</>
            : <>Il flusso netto medio del {w.year} è pari o inferiore a zero. Puoi cominciare con un obiettivo piccolo.</>}
          {w.hasPlanned && ' La media include i movimenti in programma.'}
        </p>

        <div className="glass-card rounded-[20px] p-5 mt-6 flex items-center justify-between"
          style={{ border: '1px solid rgba(var(--c-gold) / 0.22)' }}>
          <StepButton label="Togli 50 euro" onClick={() => bump(-w.goal.step)} glyph="−" />
          <div className="text-center">
            <p className="balance-num text-[38px] font-bold text-gold tracking-[-0.04em] leading-none">
              {formatEuroRound(amount)}
            </p>
            <p className="text-[11.5px] text-tertiary mt-1.5">al mese</p>
          </div>
          <StepButton label="Aggiungi 50 euro" onClick={() => bump(w.goal.step)} glyph="+" gold />
        </div>

        <div className="flex gap-2 mt-3">
          {w.goal.options.map(v => {
            const on = v === amount;
            return (
              <button key={v} type="button" onClick={() => setAmount(v)}
                className={`flex-1 rounded-xl py-2.5 text-[12.5px] transition-colors ${
                  on ? 'font-semibold text-gold' : 'glass-card text-secondary'}`}
                style={on ? {
                  background: 'rgba(var(--c-gold) / 0.10)',
                  border: '1px solid rgba(var(--c-gold) / 0.22)',
                } : undefined}>
                {formatEuroRound(v)}
              </button>
            );
          })}
        </div>

        <p className="text-[12.5px] text-tertiary leading-relaxed mt-4">
          Al ritmo di {formatEuroRound(amount)} al mese, sono {formatEuroRound(amount * 12)} in un anno.
          L’obiettivo parte dal Piano di gennaio {w.year + 1} e puoi modificarlo in qualsiasi momento.
        </p>
      </div>

      {saved ? (
        <div className="text-center">
          <p className="text-[15px] font-semibold text-gold" role="status">Obiettivo impostato ✦</p>
          <button type="button" onClick={onClose}
            className="w-full py-3 mt-3 text-[13px] font-medium text-secondary">
            Torna alla home
          </button>
        </div>
      ) : (
        <>
          {error && <p className="text-[13px] text-red mb-3" role="alert">{error}</p>}
          <button type="button" onClick={confirm} disabled={saving}
            className="cta-gold-fill w-full rounded-2xl py-[13px] text-[14px] font-semibold active:opacity-90 disabled:opacity-60 transition-opacity">
            {saving ? 'Salvataggio…' : 'Imposta obiettivo'}
          </button>
          <button type="button" onClick={onSkip}
            className="w-full py-3 mt-1 text-[13px] font-medium text-secondary">
            Non ora
          </button>
        </>
      )}
    </div>
  );
}

function StepButton({ glyph, label, onClick, gold }: {
  glyph: string; label: string; onClick: () => void; gold?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} aria-label={label}
      className={`w-10 h-10 rounded-full flex-none flex items-center justify-center text-[20px] font-medium ${
        gold ? 'text-gold' : 'text-primary'}`}
      style={{ background: `rgba(var(--c-${gold ? 'gold' : 'primary'}) / ${gold ? 0.14 : 0.06})` }}>
      {glyph}
    </button>
  );
}

export function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="Chiudi"
      className="text-secondary w-11 h-11 -mr-2 inline-flex items-center justify-center rounded-full active:opacity-60 transition-opacity">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="2.4" strokeLinecap="round">
        <path d="M18 6 6 18M6 6l12 12" />
      </svg>
    </button>
  );
}
