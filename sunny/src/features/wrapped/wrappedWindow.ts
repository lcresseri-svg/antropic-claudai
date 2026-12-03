/**
 * Finestra del Sunny Wrapped — modulo puro.
 *
 * Ogni edizione si apre a dicembre e resta disponibile fino al 31.
 * Il 2026 ha un orario di lancio dedicato, condiviso con il promemoria push.
 *
 * Il periodo raccontato NON si ferma ai mesi chiusi: va dal 1° gennaio alla
 * fine del mese in corso e comprende sia ciò che è già avvenuto sia ciò che è
 * già programmato (previsti e ricorrenti proiettati). A fine dicembre questo
 * significa l'anno intero, dicembre compreso: chi guarda il Wrapped il 20
 * dicembre vede l'anno che sta per chiudersi, non undici dodicesimi.
 *
 * L'admin può aprirlo in qualsiasi momento dell'anno (voce in Impostazioni):
 * lì la finestra non conta, ma la regola del periodo sì — a marzo racconta
 * gennaio-marzo, con marzo che include il programmato.
 *
 * Modulo puro: il chiamante fornisce l’istante o la data contabile.
 */
import { WRAPPED_2026_LAUNCH_ENABLED, WRAPPED_LAUNCH_AT, WRAPPED_LAUNCH_YEAR, WRAPPED_OPEN_DAY } from '../../../../functions/src/domain/wrappedRelease';
import { todayRomeISO } from '../../shared/romeDate';

export { WRAPPED_OPEN_DAY };

/** Il Wrapped vive a dicembre. */
export const WRAPPED_MONTH = 12;
/** Ultimo giorno in cui resta aperto. */
export const WRAPPED_LAST_DAY = 31;

const pad = (n: number) => String(n).padStart(2, '0');

/** Giorni del mese (1-based) di un anno — gestisce i bisestili. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** L'anno il cui Wrapped è in finestra a Roma. */
export function wrappedSeasonYear(now: Date): number | null {
  if (!Number.isFinite(now.getTime())) return null;
  const [y, m, d] = todayRomeISO(now).split('-').map(Number);
  if (m !== WRAPPED_MONTH) return null;
  if (y === WRAPPED_LAUNCH_YEAR) return WRAPPED_2026_LAUNCH_ENABLED && now.getTime() >= WRAPPED_LAUNCH_AT ? y : null;
  if (d < WRAPPED_OPEN_DAY || d > WRAPPED_LAST_DAY) return null;
  return y;
}

/** Siamo dentro la finestra di apertura automatica? */
export function isWrappedInSeason(now: Date): boolean {
  return wrappedSeasonYear(now) !== null;
}

/**
 * Il Wrapped di `year` è apribile a `todayISO`?
 *
 * Si racconta SOLO l'anno in corso: un deep link vecchio (`/wrapped/2026`
 * aperto nel 2027) non deve riaprire una retrospettiva fuori stagione con
 * numeri che nel frattempo non significano più niente.
 * L'admin salta la finestra, non l'anno.
 */
export function canOpenWrapped(
  year: number,
  now: Date,
  opts: { admin?: boolean } = {},
): boolean {
  if (!Number.isInteger(year) || !Number.isFinite(now.getTime())) return false;
  if (year !== Number(todayRomeISO(now).slice(0, 4))) return false;
  return opts.admin === true || isWrappedInSeason(now);
}

/**
 * Ultimo giorno raccontato, incluso: la fine del mese in corso per l'anno
 * corrente, il 31 dicembre per un anno già chiuso. È il confine entro cui il
 * "programmato" viene contato — oltre, si starebbe raccontando un anno che
 * ancora non esiste.
 */
export function wrappedPeriodEnd(year: number, todayISO: string): string {
  const [ty, tm] = todayISO.split('-').map(Number);
  if (year < ty) return `${year}-12-31`;
  // Anno futuro: non c'è niente da raccontare, ma la funzione resta totale.
  const month = year === ty ? tm : 1;
  return `${year}-${pad(month)}-${pad(daysInMonth(year, month))}`;
}

/** Quanti mesi copre il racconto (1–12). */
export function wrappedMonthsCovered(year: number, todayISO: string): number {
  return Number(wrappedPeriodEnd(year, todayISO).slice(5, 7));
}
