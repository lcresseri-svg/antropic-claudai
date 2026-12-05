import { normalizeMilanTicker } from "./domain/investmentTicker";
import { GoogleAuth } from "google-auth-library";
import { Instrument, Quote } from "./domain/investmentLedger";
import {
  parseSheetRows,
  parseFonte,
  parseFideuram,
  validateInstrument,
} from "./domain/investmentSources";
import { fetchWithTimeout } from "./shared";
const SHEET = "1xWv-xQblSgqhE-LzBTsM0C9l9hylDpJjSnb8nk7Js-4";
export async function fetchInvestmentQuote(
  i: Instrument,
  period: string,
): Promise<Quote> {
  validateInstrument(i);
  if (i.provider === "sheets") {
    const client = await new GoogleAuth({
      scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
    }).getClient();
    const base = `https://sheets.googleapis.com/v4/spreadsheets/${SHEET}`;
    const [response, meta, formulas] = await Promise.all([
      client.request<{ values: unknown[][] }>({
        url: base + "/values/Quotazioni!A:D",
        params: {
          valueRenderOption: "UNFORMATTED_VALUE",
          dateTimeRenderOption: "SERIAL_NUMBER",
        },
        timeout: 15000,
      }),
      client.request<{ properties: { locale: string; timeZone: string } }>({
        url: base,
        params: { fields: "properties(locale,timeZone)" },
        timeout: 15000,
      }),
      client.request<{ values: unknown[][] }>({
        url: base + "/values/Quotazioni!D:D",
        params: { valueRenderOption: "FORMULA" },
        timeout: 15000,
      }),
    ]);
    const row = (response.data.values ?? []).findIndex(
      (r) => typeof r[0] === "string" && normalizeMilanTicker(r[0]) === normalizeMilanTicker(i.symbol),
    );
    if (
      row >= 0 &&
      /\b(NOW|TODAY|ADESSO|OGGI)\s*\(/i.test(
        String(formulas.data.values?.[row]?.[0] ?? ""),
      )
    )
      throw new Error("La data quotazione deve essere tradetime, non NOW().");
    const q = parseSheetRows(
      response.data.values ?? [],
      i.symbol,
      meta.data.properties.timeZone,
      meta.data.properties.locale,
    );
    if (q.period < period)
      throw new Error("Quotazione della seduta attesa non ancora disponibile.");
    return q;
  }
  const url =
    i.provider === "fonte"
      ? "https://www.fondofonte.it/gestione-finanziaria/i-valori-quota-dei-comparti/comparto-dinamico/"
      : "https://www.fideuramvita.it/rendimenti-e-rendiconti/fondo-pensione-fideuram";
  const r = await fetchWithTimeout(
    url,
    { headers: { "User-Agent": "Sunny investment valuation/1.0" } },
    15000,
  );
  if (!r.ok) throw new Error(`Fonte ufficiale non disponibile (${r.status}).`);
  const html = await r.text();
  if (html.length > 8_000_000) throw new Error("Risposta fonte troppo grande.");
  return i.provider === "fonte"
    ? parseFonte(html, period)
    : parseFideuram(html, i.symbol, period);
}
