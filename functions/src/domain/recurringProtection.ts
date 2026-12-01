const contentFields = [
  "type",
  "amount",
  "description",
  "category",
  "account",
  "toAccount",
  "notes",
  "shared",
  "direction",
  "tfr",
  "statsSpreadMonths",
] as const;
type SeriesContent = Partial<
  Record<(typeof contentFields)[number] | "seriesOverride", unknown>
>;
/** The same conservative protection is used by app and authoritative investment writes. */
export function isRecurringOverride(
  instance: SeriesContent,
  template: SeriesContent,
): boolean {
  if (instance.seriesOverride) return true;
  return contentFields.some((key) => {
    const a = instance[key],
      b = template[key];
    if (key === "direction") return (a ?? "in") !== (b ?? "in");
    if (key === "notes") return (a ?? "") !== (b ?? "");
    if (key === "shared" || key === "tfr") return (a ?? 0) !== (b ?? 0);
    return a !== b;
  });
}
