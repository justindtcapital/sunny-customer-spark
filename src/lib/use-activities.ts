// Shared client-side loader for BD/GTM activities from the sheet tabs. The detail
// panels (Contact and PortCo) all call this; a module-level cache + in-flight
// promise dedupes the fetch so opening several records doesn't re-hit the server
// (which is itself cached 5 min). Refreshes once per page load.

import { useEffect, useState } from "react";
import { fetchAsanaActivities, fetchPortdevActivitiesFn } from "@/utils/asana.functions";
import type { AsanaActivity } from "@/lib/types";
import type { RecordedIntroduction } from "@/lib/portdev-touches";

type PortdevData = { activities: AsanaActivity[]; introductions: RecordedIntroduction[] };
const NO_PORTDEV: PortdevData = { activities: [], introductions: [] };

let cache: AsanaActivity[] | null = null;
let inflight: Promise<AsanaActivity[]> | null = null;

export function useAsanaActivities() {
  const [activities, setActivities] = useState<AsanaActivity[]>(cache ?? []);
  const [loading, setLoading] = useState(cache === null);

  useEffect(() => {
    if (cache !== null) return;
    let cancelled = false;
    if (!inflight) {
      inflight = fetchAsanaActivities()
        .then((a) => {
          cache = a;
          return a;
        })
        .catch(() => {
          cache = [];
          return [];
        });
    }
    inflight.then((a) => {
      if (!cancelled) {
        setActivities(a);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return { activities, loading };
}

let portdevCache: PortdevData | null = null;
let portdevInflight: Promise<PortdevData> | null = null;

/** BD/GTM activity for dashboards: the older log plus everything recorded in Venture Pulse. */
export function usePortdevActivities() {
  const [data, setData] = useState<PortdevData>(portdevCache ?? NO_PORTDEV);
  const [loading, setLoading] = useState(portdevCache === null);

  useEffect(() => {
    if (portdevCache !== null) return;
    let cancelled = false;
    if (!portdevInflight) {
      portdevInflight = fetchPortdevActivitiesFn()
        .then((a) => {
          portdevCache = a;
          return a;
        })
        .catch(() => {
          portdevInflight = null;
          return NO_PORTDEV;
        });
    }
    portdevInflight.then((a) => {
      if (!cancelled) {
        setData(a);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return { activities: data.activities, introductions: data.introductions, loading };
}
