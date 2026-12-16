// Reads every matching row for the overview numbers. The numbers are either complete or not
// shown at all: any failed page, a cancelled read, a cursor that does not move forward, or a row
// count that does not match makes the whole read fail. There is no limit on rows or pages.

/** Rows asked for per request. The read never relies on getting this many back. */
export const STAT_PAGE_SIZE = 500;

export class IncompleteStatsError extends Error {}

/** The read was stopped on purpose (the person moved on, or a newer read replaced it). */
export class StatsCancelledError extends IncompleteStatsError {}

export interface ScanProgress {
  /** Rows read so far in the current pass. */
  rows: number;
  /** Non-empty pages read so far in the current pass. */
  pages: number;
}

export interface ScanOptions {
  /** Checked before every request; once aborted the read throws and hands back nothing. */
  signal?: AbortSignal;
  /** Called after every page that held rows. */
  onProgress?: (progress: ScanProgress) => void;
}

export type FetchStatPage<T> = (
  afterId: string | null,
  limit: number,
  signal?: AbortSignal,
) => Promise<T[]>;

function stopIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new StatsCancelledError("the read was cancelled");
}

async function scanOnce<T extends { id: string }>(
  fetchPage: FetchStatPage<T>,
  pageSize: number,
  options: ScanOptions,
  seen: ScanProgress,
): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | null = null;
  seen.rows = 0;
  seen.pages = 0;
  for (;;) {
    stopIfCancelled(options.signal);
    const page = await fetchPage(cursor, pageSize, options.signal);
    stopIfCancelled(options.signal);
    // Only an empty answer ends the read: a server may return fewer rows than asked for.
    if (page.length === 0) return rows;
    for (const row of page) {
      if (cursor !== null && row.id <= cursor) {
        throw new IncompleteStatsError("the page cursor did not move forward");
      }
      cursor = row.id;
      rows.push(row);
    }
    seen.rows = rows.length;
    seen.pages += 1;
    options.onProgress?.({ rows: seen.rows, pages: seen.pages });
  }
}

/**
 * Every row, in id order. After the read the row count is checked against the database's own
 * count; one mismatch (rows changed while reading) triggers a single re-read, a second one fails.
 *
 * Not a database snapshot: an equal number of rows added and removed during the read still
 * passes the count check. Requests and memory grow with the number of rows; running out of
 * either fails the whole read, it never shortens it.
 */
export async function scanAllRows<T extends { id: string }>(
  fetchPage: FetchStatPage<T>,
  countAll: (signal?: AbortSignal) => Promise<number>,
  pageSize: number = STAT_PAGE_SIZE,
  options: ScanOptions = {},
): Promise<T[]> {
  const startedAt = Date.now();
  const seen: ScanProgress = { rows: 0, pages: 0 };
  let reread = false;
  // Counts only, never task content.
  const report = (outcome: "complete" | "cancelled" | "failed") =>
    console.info(
      JSON.stringify({
        event: "task_stats_read",
        outcome,
        rows: seen.rows,
        pages: seen.pages,
        ms: Date.now() - startedAt,
        reread,
      }),
    );
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      reread = attempt > 0;
      const rows = await scanOnce(fetchPage, pageSize, options, seen);
      const expected = await countAll(options.signal);
      stopIfCancelled(options.signal);
      if (rows.length === expected) {
        report("complete");
        return rows;
      }
    }
    throw new IncompleteStatsError("the rows read do not match the row count");
  } catch (error) {
    report(options.signal?.aborted ? "cancelled" : "failed");
    throw error;
  }
}
