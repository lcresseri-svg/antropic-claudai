import { useEffect, useState } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { db } from "../../lib/firebase";
import { useSettings } from "../../shared/providers/settings";
import { AccountBalanceLineChart } from "../dashboard/AccountBalanceLineChart";
import { formatCurrency } from "../../utils";
/** Only server-published observations. The existing paid-in chart remains separate. */
export function AutomaticValueHistory({ categoryId }: { categoryId: string }) {
  const { investmentAutomation: a } = useSettings();
  const [points, setPoints] = useState<{ label: string; value: number }[]>([]),
    [error, setError] = useState("");
  useEffect(() => {
    if (!a?.uid || !a.positions[categoryId]) return;
    return onSnapshot(
      collection(
        db,
        "users",
        a.uid,
        "investmentPositions",
        categoryId,
        "valuations",
      ),
      (s) => {
        const daily = new Map<string, number>();
        s.docs
          .map((d) => d.data())
          .sort((x, y) => (x.revision ?? 0) - (y.revision ?? 0))
          .forEach((v) => {
            const date = v.manualValue?.date ?? v.createdAt?.slice(0, 10);
            const value = Number(
              v.manualValue?.valueEUR ?? v.valuation?.valueEUR,
            );
            if (date && Number.isFinite(value)) daily.set(date, value);
          });
        setPoints(
          [...daily]
            .sort(([x], [y]) => x.localeCompare(y))
            .map(([label, value]) => ({ label, value })),
        );
        setError("");
      },
      () => setError("Storico controvalori non disponibile."),
    );
  }, [a?.uid, categoryId, !!a?.positions[categoryId]]);
  if (!a?.positions[categoryId]) return null;
  return (
    <section className="border-t border-divider py-3">
      <h3 className="text-base font-semibold text-primary">
        Controvalore nel tempo
      </h3>
      <p className="text-sm text-secondary mb-3">
        Rilevazioni disponibili dal collegamento. I versamenti sono nel grafico
        del capitale.
      </p>
      {points.length > 1 ? (
        <AccountBalanceLineChart
          title="Controvalore rilevato"
          metricLabel="Controvalore"
          points={points}
          formatValue={formatCurrency}
          color="var(--accent-blue)"
        />
      ) : (
        <p className="text-sm text-secondary">
          {error ||
            "Il grafico apparirà con almeno due rilevazioni in giorni diversi."}
        </p>
      )}
    </section>
  );
}
