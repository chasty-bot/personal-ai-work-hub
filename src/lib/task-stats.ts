// Reads every matching row for the overview numbers. The numbers are either complete or not
// shown at all: any failed page, a cursor that does not move forward, or a row count that does
// not match makes the whole read fail.

/** Rows asked for per request. The read never relies on getting this many back. */
export const STAT_PAGE_SIZE = 500;
/** A stop for runaway reads. Going past it is an error, never a shortened result. */
export const STAT_MAX_ROWS = 1_000_000;

export class IncompleteStatsError extends Error {}

export type FetchStatPage<T> = (afterId: string | null, limit: number) => Promise<T[]>;

async function scanOnce<T extends { id: string }>(
  fetchPage: FetchStatPage<T>,
  pageSize: number,
): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | null = null;
  for (;;) {
    const page = await fetchPage(cursor, pageSize);
    // Only an empty answer ends the read: a server may return fewer rows than asked for.
    if (page.length === 0) return rows;
    for (const row of page) {
      if (cursor !== null && row.id <= cursor) {
        throw new IncompleteStatsError("the page cursor did not move forward");
      }
      cursor = row.id;
      rows.push(row);
    }
    if (rows.length > STAT_MAX_ROWS)
      throw new IncompleteStatsError("too many rows to total safely");
  }
}

/**
 * Every row, in id order. After the read the row count is checked against the database's own
 * count; one mismatch (rows changed while reading) triggers a single re-read, a second one fails.
 */
export async function scanAllRows<T extends { id: string }>(
  fetchPage: FetchStatPage<T>,
  countAll: () => Promise<number>,
  pageSize: number = STAT_PAGE_SIZE,
): Promise<T[]> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const rows = await scanOnce(fetchPage, pageSize);
    if (rows.length === (await countAll())) return rows;
  }
  throw new IncompleteStatsError("the rows read do not match the row count");
}
