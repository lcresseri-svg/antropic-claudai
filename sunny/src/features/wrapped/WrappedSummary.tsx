import { formatCurrency, formatEuroRound } from '../../utils';
import { WRAPPED_TOP_CATS, type WrappedStoryId, type YearWrapped } from './yearWrapped';
import { WrappedKeepsakeCard } from './WrappedKeepsakeCard';
import { WrappedMacroAreas } from './WrappedMacroAreas';
import { incomeComparisonPeriodText } from './wrappedIncomeCopy';

interface Cell { label: string; value: string; tone?: 'gold' | 'green' | 'red' }

function buildCells(w: YearWrapped, enableInvestments: boolean): Cell[] {
  const cells: Cell[] = [];
  if (w.incomeTotal > 0) cells.push({ label: 'Entrate', value: formatCurrency(w.incomeTotal), tone: 'green' });
  cells.push({ label: 'Uscite', value: formatCurrency(w.expenseTotal) });
  cells.push({ label: 'Flusso netto', value: formatCurrency(w.saved), tone: w.saved >= 0 ? 'green' : 'red' });
  if (w.savingsRate !== null) {
    cells.push({ label: 'Flusso netto / entrate', value: `${Math.round(w.savingsRate * 1000) / 10}%`.replace('.', ','), tone: 'gold' });
  }
  if (enableInvestments && w.investedTotal > 0) {
    cells.push({ label: 'Investito', value: formatCurrency(w.investedTotal), tone: 'gold' });
  }
  if (w.netWorthEnd !== null) cells.push({ label: 'Patrimonio', value: formatCurrency(w.netWorthEnd) });
  if (w.closedMonths.length) cells.push({ label: 'Media mesi chiusi', value: formatCurrency(w.expenseMonthlyAvg) });
  cells.push({ label: 'Movimenti', value: new Intl.NumberFormat('it-IT').format(w.txCount) });
  if (w.peakMonth) cells.push({ label: 'Mese più caro', value: `${w.peakMonth.label} · ${formatEuroRound(w.peakMonth.expense)}` });
  if (w.lightestMonth && w.lightestMonth.key !== w.peakMonth?.key) {
    cells.push({ label: 'Più leggero', value: `${w.lightestMonth.label} · ${formatEuroRound(w.lightestMonth.expense)}` });
  }
  if (w.savingStreak >= 2) cells.push({ label: 'Streak', value: `${w.savingStreak} mesi`, tone: 'gold' });
  if (w.vsPrevYear?.expensePct != null) {
    const pct = Math.round(w.vsPrevYear.expensePct * 1000) / 10;
    cells.push({
      label: `vs ${w.year - 1}`,
      value: `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${String(Math.abs(pct)).replace('.', ',')}% speso`,
      tone: pct <= 0 ? 'green' : 'red',
    });
  }
  return cells;
}

const TONE: Record<NonNullable<Cell['tone']>, string> = {
  gold: 'text-gold', green: 'text-green', red: 'text-red',
};

interface Props {
  w: YearWrapped;
  onGoal: () => void;
  enableInvestments?: boolean;
  featured?: WrappedStoryId | null;
  onReplay?: () => void;
}

export function WrappedSummary({ w, onGoal, enableInvestments = true, featured, onReplay }: Props) {
  const head = w.categories.slice(0, WRAPPED_TOP_CATS);
  const last = w.months[w.months.length - 1];
  const lastClosed = w.closedMonths[w.closedMonths.length - 1];

  return (
    <div className="px-5 pb-10 pt-6">
      <h1 className="text-[28px] font-bold text-primary tracking-[-0.03em] mt-1">Tutto in una schermata</h1>
      <p className="text-[12px] text-tertiary mt-1.5">
        Gennaio–{last?.label.toLowerCase() ?? 'dicembre'} {w.year}
        {w.hasPlanned && ' · il programmato è compreso'}
      </p>

      <WrappedKeepsakeCard w={w} featured={featured} />

      <h2 className="text-[15px] font-semibold text-primary mt-7 mb-3">I dettagli dell’anno</h2>
      {lastClosed && lastClosed.key !== last?.key && (
        <p className="text-[12px] text-secondary mb-3">Statistiche mensili fino a {lastClosed.label.toLowerCase()}.</p>
      )}
      <div className="grid grid-cols-2 gap-2">
        {buildCells(w, enableInvestments).map(c => (
          <div key={c.label} className="glass-card rounded-2xl p-[13px]">
            <p className="label-caps text-tertiary mb-1.5">{c.label}</p>
            <p className={`text-[17px] font-semibold balance-num ${c.tone ? TONE[c.tone] : 'text-primary'}`}>
              {c.value}
            </p>
          </div>
        ))}
      </div>

      {w.incomeComparison && w.incomeComparison.delta > 0 && (
        <div className="glass-card rounded-2xl p-[15px] mt-2">
          <p className="label-caps text-tertiary">Una buona notizia</p>
          <p className="text-[17px] font-semibold text-primary mt-2">Le entrate sono cresciute.</p>
          <p className="text-[24px] font-bold text-green balance-num mt-2">+{formatCurrency(w.incomeComparison.delta)}</p>
          <p className="text-[12px] text-secondary leading-relaxed mt-2">
            Incassati in più rispetto allo stesso periodo del {w.year - 1}.
            {' '}{incomeComparisonPeriodText(w.incomeComparison)}
          </p>
        </div>
      )}

      {w.categories.length >= 2 && w.macroAreas.some(m=>m.id!==null) && (
        <div className="glass-card rounded-2xl p-[15px] mt-2">
          <p className="label-caps text-tertiary">Le tue macro aree</p>
          <WrappedMacroAreas areas={w.macroAreas} />
          <p className="text-[12px] text-secondary leading-relaxed mt-3">Secondo le tue categorie attuali{w.hasPlanned ? '; il programmato è compreso' : ''}.</p>
        </div>
      )}

      {w.frequentExpense && (
        <div className="glass-card rounded-2xl p-[15px] mt-2">
          <p className="label-caps text-tertiary">La voce che torna più spesso</p>
          <p className="text-[17px] font-semibold text-primary mt-2 break-words">{w.frequentExpense.categoryIcon} {w.frequentExpense.description}</p>
          <p className="text-[13px] text-secondary leading-relaxed mt-2">
            {w.frequentExpense.count} registrazioni in {w.frequentExpense.months} {w.frequentExpense.months===1?'mese':'mesi'} · {formatCurrency(w.frequentExpense.total)} netti.
            {' '}{w.frequentExpense.source==='series'?'Stessa serie.':'Stessa descrizione e categoria.'} Solo spese già avvenute.
          </p>
        </div>
      )}

      {head.length > 0 && (
        <div className="glass-card rounded-2xl p-[15px] mt-2">
          <p className="label-caps text-tertiary mb-3">Le tue categorie dell'anno</p>
          <div className="space-y-2.5">
            {head.map(c => (
              <div key={c.id} className="flex items-center gap-2.5">
                <span className="w-2.5 h-2.5 rounded-full flex-none" style={{ background: c.color }} />
                <span className="flex-1 text-[13px] text-secondary truncate">{c.label}</span>
                <span className="text-[13px] font-semibold text-primary balance-num">{formatCurrency(c.total)}</span>
              </div>
            ))}
            {w.otherCategories.count > 0 && (
              <div className="flex items-center gap-2.5">
                <span className="w-2.5 h-2.5 rounded-full flex-none bg-tertiary" />
                <span className="flex-1 text-[13px] text-secondary">Altre {w.otherCategories.count}</span>
                <span className="text-[13px] font-semibold text-primary balance-num">
                  {formatCurrency(w.otherCategories.total)}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {w.hasPlanned && (
        <p className="text-[12px] text-tertiary leading-relaxed mt-4 px-1">
          {w.realizedCount} movimenti sono già avvenuti, {w.plannedCount} sono programmati e non ancora
          successi. Quando avverranno, questi numeri non cambieranno: sono già contati qui.
        </p>
      )}

      <button type="button" onClick={onGoal}
        className="cta-gold-fill w-full min-h-[44px] rounded-[14px] py-3 text-[13.5px] font-semibold mt-6 active:opacity-90 transition-opacity">
        Imposta l'obiettivo {w.year + 1}
      </button>
      {onReplay && (
        <button type="button" className="wrapped-summary-replay w-full mt-2" onClick={onReplay}>
          Torna all’inizio
        </button>
      )}
    </div>
  );
}
