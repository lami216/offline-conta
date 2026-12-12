type OpeningCorrection = {
  type?: unknown;
  status?: unknown;
  isReversal?: unknown;
  occurredAt?: unknown;
  openingCorrectionSequence?: unknown;
  openingBalanceAfter?: unknown;
};

const sequence = (row: OpeningCorrection) => {
  const value = Number(row.openingCorrectionSequence);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
};

/** Persist posting order independently of the selected accounting day and the wall clock. */
export function nextOpeningCorrectionSequence(rows: OpeningCorrection[]) {
  const next = rows.reduce((max, row) => Math.max(max, sequence(row)), 0) + 1;
  if (!Number.isSafeInteger(next)) throw new Error("Opening correction sequence exhausted");
  return next;
}

export function selectLatestOpeningCorrection<T extends OpeningCorrection>(rows: T[], currentOpening: unknown): T | null {
  const active = rows.filter(row => row.type === "opening-balance-correction" && row.status !== "reversed" && row.isReversal !== true);
  if (!active.length) return null;
  const lastSequence = active.reduce((max, row) => Math.max(max, sequence(row)), 0);
  if (lastSequence > 0) {
    const candidates = active.filter(row => sequence(row) === lastSequence);
    return candidates.length === 1 ? candidates[0] : null;
  }
  const lastTime = active.reduce((time, row) => {
    const occurredAt = String(row.occurredAt ?? "");
    return occurredAt > time ? occurredAt : time;
  }, "");
  const candidates = active.filter(row => String(row.occurredAt ?? "") === lastTime);
  if (candidates.length === 1) return candidates[0];
  const terminal = candidates.filter(row => row.openingBalanceAfter != null && Number(row.openingBalanceAfter) === Number(currentOpening));
  return terminal.length === 1 ? terminal[0] : null;
}
