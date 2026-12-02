import { normalizeMilanTicker } from "./investmentTicker";
import { load } from "cheerio";
import {
  dec,
  monthDueDate,
  AssetClass,
  Quote,
  Instrument,
  instrumentKey,
} from "./investmentLedger";
const months = [
  "gennaio",
  "febbraio",
  "marzo",
  "aprile",
  "maggio",
  "giugno",
  "luglio",
  "agosto",
  "settembre",
  "ottobre",
  "novembre",
  "dicembre",
];
const iso = (s: string) => {
  const d = new Date(s);
  if (!Number.isFinite(d.getTime()))
    throw new Error("Data quotazione non valida.");
  return d.toISOString();
};
const euro = (s: string) =>
  dec(
    s
      .trim()
      .replace(/€/g, "")
      .replace(/\s/g, "")
      .replace(/\./g, "")
      .replace(",", "."),
  ).toString();
function quote(
  key: string,
  price: string,
  date: string,
  period: string,
  source: string,
): Quote {
  if (dec(price).lte(0)) throw new Error("Prezzo non valido.");
  return {
    instrumentKey: key,
    priceEUR: price,
    asOf: iso(date),
    period,
    source,
  };
}
export function sheetTimestamp(
  value: unknown,
  zone?: string,
  locale = "it_IT",
): string {
  if (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/.test(value)
  )
    return iso(value);
  if (!zone) throw new Error("Data quotazione: fuso foglio necessario.");
  let wall: Date;
  if (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value > 0 &&
    value < 100000
  ) {
    wall = new Date(Math.round((value - 25569) * 86400)*1000);
  } else if (typeof value === "string") {
    const m = value
      .trim()
      .match(
        /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})[ ,T]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?$/,
      );
    if (!m) throw new Error("Data/ora quotazione non valida.");
    const us = locale === "en_US";
    wall = new Date(
      Date.UTC(
        Number(m[3]),
        Number(m[us ? 1 : 2]) - 1,
        Number(m[us ? 2 : 1]),
        Number(m[4]),
        Number(m[5]),
        Number(m[6] ?? 0),
      ),
    );
  } else throw new Error("Data quotazione non valida.");
  const naive = wall.getTime();
  if (!Number.isFinite(naive)) throw new Error("Data quotazione non valida.");
  const formatter = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const at = (instant: number) => {
    const p = Object.fromEntries(
      formatter.formatToParts(new Date(instant)).map((v) => [v.type, v.value]),
    );
    return Date.UTC(
      +p.year,
      +p.month - 1,
      +p.day,
      +p.hour,
      +p.minute,
      +p.second,
    );
  };
  let instant = naive;
  for (let n = 0; n < 3; n++) instant = naive - (at(instant) - instant);
  if (
    at(instant) !== naive ||
    at(instant - 3600000) === naive ||
    at(instant + 3600000) === naive
  )
    throw new Error("Data ambigua nel cambio d’ora: usare ISO con fuso.");
  return new Date(instant).toISOString();
}
export function parseSheetRows(
  rows: unknown[][],
  symbol: string,
  timeZone?: string,
  locale = "it_IT",
): Quote {
  const matches = rows.filter(
    (r) => typeof r[0] === "string" && normalizeMilanTicker(r[0]) === normalizeMilanTicker(symbol),
  );
  if (!matches.length) throw new Error(`Quotazione non trovata per ${symbol}. Controlla il ticker.`);
  if (matches.length > 1) throw new Error(`Ci sono più quotazioni per ${symbol} nel foglio Quotazioni.`);
  const r = matches[0];
  if (r[2] !== "EUR") throw new Error("Solo quotazioni EUR supportate.");
  if (typeof r[1] !== "number" || !Number.isFinite(r[1]) || r[1] <= 0)
    throw new Error("Quotazione non disponibile: cella non numerica.");
  const date = sheetTimestamp(r[3], timeZone, locale);
  if (Date.parse(date) > Date.now() + 300000)
    throw new Error("Quotazione nel futuro.");
  return quote(
    `sheets:${symbol}`,
    String(r[1]),
    date,
    date.slice(0, 10),
    "Google Sheets · GOOGLEFINANCE (ritardato)",
  );
}
export function parseFonte(html: string, period: string): Quote {
  const $ = load(html);
  const values = new Map<string, string>();
  $("h5.toggle-acf").each((_, heading) => {
    const year = $(heading).text().trim();
    if (!/^20\d\d$/.test(year)) return;
    $(heading)
      .next(".toggle-content-acf")
      .find(".toggle_element_row")
      .each((_, row) => {
        const cells = $(row)
          .find("span")
          .map((_, c) => $(c).text().trim())
          .get();
        const m = months.indexOf(cells[0]?.toLowerCase());
        if (m >= 0 && cells[1])
          values.set(
            `${year}-${String(m + 1).padStart(2, "0")}`,
            euro(cells[1]),
          );
      });
  });
  // Table variant retained for source revisions and minimal fixtures.
  $("table").each((_, table) => {
    const year = $(table)
      .prevAll("h1,h2,h3,h4,h5,p")
      .first()
      .text()
      .match(/20\d\d/)?.[0];
    if (!year) return;
    $(table)
      .find("tr")
      .each((_, row) => {
        const cells = $(row)
          .find("td,th")
          .map((_, c) => $(c).text().trim())
          .get();
        const m = months.indexOf(cells[0]?.toLowerCase());
        if (m >= 0 && cells[1])
          values.set(
            `${year}-${String(m + 1).padStart(2, "0")}`,
            euro(cells[1]),
          );
      });
  });
  const selected = period || [...values.keys()].sort().pop();
  const found = selected ? values.get(selected) : undefined;
  if (!found || !selected)
    throw new Error(`Valore quota ${period} non ancora pubblicato.`);
  return quote(
    "fonte:DINAMICO",
    found,
    monthDueDate(selected, 31) + "T12:00:00Z",
    selected,
    "Fon.Te. · ufficiale",
  );
}
export function parseFideuram(
  html: string,
  symbol: string,
  period: string,
): Quote {
  const $ = load(html);
  const values: Quote[] = [];
  $("[aria-label]").each((_, el) => {
    const label = $(el).attr("aria-label") ?? "";
    const m = label.match(
      /^FIDEURAM (CRESCITA|MILLENNIALS)\. Data (\d{2})\/(\d{2})\/(\d{4})\. Valore quota in Euro ([\d.,]+)/i,
    );
    if (m && m[1].toUpperCase() === symbol.toUpperCase()) {
      const date = `${m[4]}-${m[3]}-${m[2]}`;
      values.push(
        quote(
          `fideuram:${symbol}`,
          euro(m[5]),
          date + "T12:00:00Z",
          date.slice(0, 7),
          "Fideuram Vita · ufficiale",
        ),
      );
    }
  });
  $("tr").each((_, row) => {
    const cells = $(row)
      .find("td,th")
      .map((_, c) => $(c).text().replace(/\s+/g, " ").trim())
      .get();
    if (!cells.some((c) => c.toUpperCase() === symbol.toUpperCase())) return;
    const date = cells.join(" ").match(/(\d{2})\/(\d{2})\/(\d{4})/);
    const price = cells.find((c) => /^€?\s*\d+[.,]\d+\s*€?$/.test(c));
    if (date && price) {
      const asOf = `${date[3]}-${date[2]}-${date[1]}`;
      values.push(
        quote(
          `fideuram:${symbol}`,
          euro(price),
          asOf + "T12:00:00Z",
          asOf.slice(0, 7),
          "Fideuram Vita · ufficiale",
        ),
      );
    }
  });
  const result = values
    .filter((q) => !period || q.period === period)
    .sort((a, b) => b.asOf.localeCompare(a.asOf))[0];
  if (!result)
    throw new Error(`Valore quota ${symbol} ${period} non ancora pubblicato.`);
  return result;
}
// Deliberately bounded exchange coverage: additional markets require calendar fixtures before admission.
const exchanges: Record<
  string,
  { zone: string; close: number; holidays: string[] }
> = {
  BIT: {
    zone: "Europe/Rome",
    close: 18 * 60,
    holidays: [
      "01-01",
      "04-03",
      "04-06",
      "05-01",
      "12-24",
      "12-25",
      "12-26",
      "12-31",
    ],
  },
};
export function duePeriod(
  kind: AssetClass,
  now: Date,
  pensionDay: number,
  exchange = "BIT",
): string | null {
  const cal = exchanges[exchange];
  if (kind !== "pension" && !cal) return null;
  const zone = kind === "pension" ? "Europe/Rome" : cal.zone;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("sv-SE", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  if (kind === "pension") {
    const cycleOffset =
      date < monthDueDate(date.slice(0, 7), pensionDay) ? 3 : 2;
    const prior = new Date(
      Date.UTC(Number(parts.year), Number(parts.month) - cycleOffset, 1),
    );
    return prior.toISOString().slice(0, 7);
  }
  // Calendar fixtures cover 2026–2028. Fail closed outside maintained years.
  const year = Number(parts.year);
  if (year < 2026 || year > 2028) return null;
  const easter: Record<number, string[]> = {
    2026: ["04-03", "04-06"],
    2027: ["03-26", "03-29"],
    2028: ["04-14", "04-17"],
  };
  const holiday = (d: string) =>
    cal.holidays
      .filter((h) => !["04-03", "04-06"].includes(h))
      .concat(easter[year] ?? [])
      .includes(d.slice(5));
  const weekday = new Date(date + "T12:00:00Z").getUTCDay();
  if (
    weekday === 0 ||
    weekday === 6 ||
    holiday(date) ||
    Number(parts.hour) * 60 + Number(parts.minute) < cal.close
  )
    return null;
  if (kind === "bond") {
    let next = new Date(date + "T12:00:00Z");
    next.setUTCDate(next.getUTCDate() + 1);
    while (
      next.getUTCDay() !== 0 &&
      next.getUTCDay() !== 6 &&
      holiday(next.toISOString().slice(0, 10))
    )
      next.setUTCDate(next.getUTCDate() + 1);
    if (next.getUTCDay() !== 0 && next.getUTCDay() !== 6) return null;
  }
  return date;
}
export function validateInstrument(i: Instrument): void {
  if (i.currency !== "EUR") throw new Error("V1 automatica solo EUR.");
  if (
    i.provider === "sheets" &&
    (!/^BIT:[A-Z0-9._-]{1,30}$/.test(i.symbol) || i.assetClass === "pension")
  )
    throw new Error(
      "Titolo non coperto: indicare ticker BIT:…; altre borse manuali.",
    );
  if (
    i.provider === "fonte" &&
    (i.symbol !== "DINAMICO" || i.assetClass !== "pension")
  )
    throw new Error("Comparto Fon.Te. non supportato.");
  if (
    i.provider === "fideuram" &&
    (!["CRESCITA", "MILLENNIALS"].includes(i.symbol) ||
      i.assetClass !== "pension")
  )
    throw new Error("Comparto Fideuram non supportato.");
  if (i.provider === "manual")
    throw new Error("Strumento scoperto: mantieni la gestione manuale.");
  if (
    i.provider === "sheets" &&
    i.assetClass === "bond" &&
    (i.securityType !== "etf" || i.pricingUnit !== "unit")
  )
    throw new Error(
      "Obbligazioni: necessario adattatore verificato. Mantieni manuale.",
    );
}
export { instrumentKey };
