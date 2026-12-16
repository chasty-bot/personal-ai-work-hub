// The one business time zone. Taiwan has had no daylight saving since 1980, so a fixed offset
// gives the same answer on every device, whatever its own time zone is set to.
export const BUSINESS_TIME_ZONE = "Asia/Taipei";

const TAIPEI_OFFSET_MS = 8 * 3_600_000;
const DAY_MS = 86_400_000;

/** How often an open page re-checks the date, in milliseconds. */
export const TODAY_RECHECK_MS = 60_000;

/** yyyy-MM-dd in Taiwan for the given moment; empty for an invalid moment. */
export function taipeiDateKey(moment: Date | string | number): string {
  const ms = new Date(moment).getTime();
  if (Number.isNaN(ms)) return "";
  return new Date(ms + TAIPEI_OFFSET_MS).toISOString().slice(0, 10);
}

/** HH:mm in Taiwan. */
export function taipeiTimeLabel(moment: Date | string | number): string {
  const ms = new Date(moment).getTime();
  if (Number.isNaN(ms)) return "";
  return new Date(ms + TAIPEI_OFFSET_MS).toISOString().slice(11, 16);
}

/** Milliseconds from `now` to the next midnight in Taiwan (1 to 86,400,000). */
export function msUntilNextTaipeiMidnight(now: number): number {
  return DAY_MS - ((((now + TAIPEI_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS);
}

/**
 * Reports Taiwan's date now, again every TODAY_RECHECK_MS, right after Taiwan's midnight, and
 * whenever the page comes back to the foreground. Returns a function that stops it.
 */
export function watchTaipeiToday(onDate: (dateKey: string) => void): () => void {
  const report = () => onDate(taipeiDateKey(Date.now()));
  report();
  const interval = setInterval(report, TODAY_RECHECK_MS);
  let midnight: ReturnType<typeof setTimeout>;
  const armMidnight = () => {
    midnight = setTimeout(
      () => {
        report();
        armMidnight();
      },
      msUntilNextTaipeiMidnight(Date.now()) + 50,
    );
  };
  armMidnight();
  const onVisible = () => {
    if (document.visibilityState === "visible") report();
  };
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("focus", report);
  return () => {
    clearInterval(interval);
    clearTimeout(midnight);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("focus", report);
  };
}
