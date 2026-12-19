"use client";

import { useEffect, useState } from "react";
import { localBusinessDay } from "./history-filters";

// This clock drives labels only. A new transaction with no date choice must
// use the instant the command is processed, even after Windows resumes.
export function useCurrentShopDay() {
  const [today, setToday] = useState(localBusinessDay);
  useEffect(() => {
    const refresh = () => setToday(localBusinessDay());
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    let timer: number;
    const schedule = () => {
      const now = new Date(), next = new Date(now);
      next.setHours(24,0,0,0);
      timer = window.setTimeout(() => { refresh(); schedule(); }, Math.min(60000,next.getTime()-now.getTime()+10));
    };
    schedule();
    window.document.addEventListener("visibilitychange", refresh);
    return () => { window.removeEventListener("focus", refresh); window.removeEventListener("pageshow", refresh); window.document.removeEventListener("visibilitychange", refresh); window.clearTimeout(timer); };
  }, []);
  return today;
}
