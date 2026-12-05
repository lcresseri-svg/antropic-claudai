/** Supports broker tickers such as G.MI and Google Finance tickers such as BIT:G. */
export function normalizeMilanTicker(value: string): string {
  const ticker = value.trim().toUpperCase();
  if (!ticker || ticker.includes(":")) return ticker;
  return "BIT:" + ticker.replace(/\.MI$/, "");
}
