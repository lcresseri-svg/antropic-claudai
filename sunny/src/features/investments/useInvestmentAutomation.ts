import type { CashOperation } from "../../../../functions/src/domain/investmentOperations";
import { useEffect, useState, useCallback } from "react";
import { User } from "firebase/auth";
import { collection, doc, onSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import type { Firestore } from "firebase/firestore";
import { isFeatureEnabled } from "../../shared/featureRollout";
import type {
  Position,
  InvestmentEvent,
} from "../../../../functions/src/domain/investmentLedger";
export type { Position, InvestmentEvent };
export interface AutomationConfig {
  enabled: boolean;
  pensionDay: number;
  revision: number;
}
export const automationCall = async <T = unknown>(
  data: Record<string, unknown>,
) => {
  const { functions } = await import("../../lib/firebase");
  return (
    await httpsCallable<Record<string, unknown>, T>(
      functions,
      "investmentAutomation",
    )(JSON.parse(JSON.stringify(data)))
  ).data;
};
export function useInvestmentAutomation(user: User | null, db: Firestore) {
  const allowed = isFeatureEnabled("investment_auto_valuation", user);
  const [positions, setPositions] = useState<Record<string, Position>>({});
  const [config, setConfig] = useState<AutomationConfig>({
    enabled: false,
    pensionDay: 15,
    revision: 0,
  });
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    setPositions({});
    setConfig({ enabled: false, pensionDay: 15, revision: 0 });
    setLoaded(!allowed);
    setError("");
    if (!allowed || !user) return;
    let gotPositions = false,
      gotConfig = false;
    const fail = (e: Error) => {
      setError(e.message);
      setLoaded(false);
    };
    const a = onSnapshot(
      collection(db, "users", user.uid, "investmentPositions"),
      (s) => {
        setPositions(
          Object.fromEntries(s.docs.map((d) => [d.id, d.data() as Position])),
        );
        gotPositions = true;
        setLoaded(gotConfig);
      },
      fail,
    );
    const b = onSnapshot(
      doc(db, "users", user.uid, "meta", "investmentAutomation"),
      (s) => {
        setConfig(
          s.exists()
            ? (s.data() as AutomationConfig)
            : { enabled: false, pensionDay: 15, revision: 0 },
        );
        gotConfig = true;
        setLoaded(gotPositions);
      },
      fail,
    );
    return () => {
      a();
      b();
    };
  }, [allowed, user?.uid]);
  const call = useCallback(
    <T>(data: Record<string, unknown>) => automationCall<T>(data),
    [],
  );
  return {
    allowed,
    positions: allowed ? positions : {},
    config,
    error,
    loaded,
    call,
    uid: user?.uid,
  };
}
export type InvestmentAutomation = ReturnType<typeof useInvestmentAutomation>;
export function useInvestmentEvents(
  uid: string | undefined,
  categoryId: string,
  enabled: boolean,
) {
  const [events, setEvents] = useState<
    (InvestmentEvent & {
      cash?: CashOperation;
    })[]
  >([]);
  useEffect(() => {
    setEvents([]);
    if (!uid || !enabled) return;
    let disposed = false,
      stop: (() => void) | undefined;
    void import("../../lib/firebase")
      .then(({ db }) => {
        if (disposed) return;
        stop = onSnapshot(
          collection(
            db,
            "users",
            uid,
            "investmentPositions",
            categoryId,
            "events",
          ),
          (s) =>
            setEvents(
              s.docs
                .map((d) => d.data() as InvestmentEvent)
                .sort((a, b) => b.date.localeCompare(a.date)),
            ),
          () => setEvents([]),
        );
      })
      .catch(() => setEvents([]));
    return () => {
      disposed = true;
      stop?.();
    };
  }, [uid, categoryId, enabled]);
  return events;
}
