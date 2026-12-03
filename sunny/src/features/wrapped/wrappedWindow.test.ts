import { describe, it, expect } from 'vitest';
import {
  wrappedSeasonYear, isWrappedInSeason, canOpenWrapped,
  wrappedPeriodEnd, wrappedMonthsCovered, daysInMonth,
  WRAPPED_OPEN_DAY,
} from './wrappedWindow';
import { wrappedPushYear } from '../../../../functions/src/domain/wrappedRelease';

const date = (day: string) => new Date(`${day}T12:00:00+01:00`);

describe('finestra del Wrapped', () => {
  it('apre il Wrapped 2026 alle 20:00 ora di Roma', () => {
    expect(wrappedSeasonYear(new Date('2026-12-03T18:59:59.999Z'))).toBeNull();
    expect(wrappedSeasonYear(new Date('2026-12-03T19:00:00.000Z'))).toBe(2026);
    expect(canOpenWrapped(2026, new Date('2026-12-03T18:59:59.999Z'))).toBe(false);
    expect(canOpenWrapped(2026, new Date('2026-12-03T19:00:00.000Z'))).toBe(true);
  });
  it('si apre il 20 dicembre e resta aperto fino al 31', () => {
    expect(isWrappedInSeason(date('2027-12-19'))).toBe(false);
    expect(isWrappedInSeason(date('2027-12-20'))).toBe(true);
    expect(isWrappedInSeason(date('2026-12-25'))).toBe(true);
    expect(isWrappedInSeason(new Date('2027-12-31T22:59:59Z'))).toBe(true);
    expect(isWrappedInSeason(new Date('2027-12-31T23:00:00Z'))).toBe(false);
    expect(isWrappedInSeason(date('2026-06-20'))).toBe(false);
  });

  it('riparte da solo nelle edizioni successive', () => {
    for (const y of [2027, 2030, 2041]) {
      expect(wrappedSeasonYear(date(`${y}-12-${WRAPPED_OPEN_DAY}`))).toBe(y);
    }
    expect(wrappedSeasonYear(date('2027-11-30'))).toBeNull();
  });

  it('date non valide non aprono niente e non esplodono', () => {
    const invalid = new Date(NaN);
    expect(wrappedSeasonYear(invalid)).toBeNull();
    expect(canOpenWrapped(2026, invalid)).toBe(false);
  });
});

describe('canOpenWrapped', () => {
  it('fuori finestra apre solo per l\'admin', () => {
    expect(canOpenWrapped(2026, date('2026-08-25'))).toBe(false);
    expect(canOpenWrapped(2026, date('2026-08-25'), { admin: true })).toBe(true);
    // Dentro la finestra non serve essere admin.
    expect(canOpenWrapped(2027, date('2027-12-21'))).toBe(true);
  });

  it('si racconta solo l\'anno in corso, admin compreso', () => {
    // Deep link vecchio riaperto l'anno dopo: niente Wrapped fuori stagione.
    expect(canOpenWrapped(2026, date('2027-12-21'))).toBe(false);
    expect(canOpenWrapped(2026, date('2027-12-21'), { admin: true })).toBe(false);
    expect(canOpenWrapped(2027, date('2027-12-21'))).toBe(true);
  });

  it('un anno non intero non è un anno', () => {
    expect(canOpenWrapped(NaN, date('2026-12-21'), { admin: true })).toBe(false);
    expect(canOpenWrapped(2026.5, date('2026-12-21'), { admin: true })).toBe(false);
  });
});

describe('orario della notifica Wrapped', () => {
  it('annuncia il 2026 solo nel minuto del lancio', () => {
    expect(wrappedPushYear(new Date('2026-12-03T18:59:59Z'))).toBeNull();
    expect(wrappedPushYear(new Date('2026-12-03T19:00:00Z'))).toBe(2026);
    expect(wrappedPushYear(new Date('2026-12-03T19:01:00Z'))).toBeNull();
    expect(wrappedPushYear(new Date('2026-12-20T08:00:00Z'))).toBeNull();
  });

  it('mantiene le nove del 20 dicembre per le edizioni successive', () => {
    expect(wrappedPushYear(new Date('2027-12-03T13:00:00Z'))).toBeNull();
    expect(wrappedPushYear(new Date('2027-12-20T08:00:00Z'))).toBe(2027);
  });
});

describe('periodo raccontato', () => {
  it('a dicembre copre l\'anno intero, dicembre compreso', () => {
    expect(wrappedPeriodEnd(2026, '2026-12-20')).toBe('2026-12-31');
    expect(wrappedMonthsCovered(2026, '2026-12-20')).toBe(12);
  });

  it('lanciato dall\'admin a metà anno si ferma a fine mese corrente', () => {
    expect(wrappedPeriodEnd(2026, '2026-08-25')).toBe('2026-08-31');
    expect(wrappedMonthsCovered(2026, '2026-08-25')).toBe(8);
    expect(wrappedPeriodEnd(2026, '2026-02-03')).toBe('2026-02-28');
    expect(wrappedMonthsCovered(2026, '2026-02-03')).toBe(2);
  });

  it('rispetta i bisestili', () => {
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(wrappedPeriodEnd(2028, '2028-02-10')).toBe('2028-02-29');
  });

  it('un anno già chiuso finisce il 31 dicembre', () => {
    expect(wrappedPeriodEnd(2025, '2026-08-25')).toBe('2025-12-31');
    expect(wrappedMonthsCovered(2025, '2026-08-25')).toBe(12);
  });
});
