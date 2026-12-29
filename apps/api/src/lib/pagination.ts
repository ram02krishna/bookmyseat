export interface PaginationParams {
  limit?: number;
  offset: number;
}

/**
 * Parses optional ?limit= and ?offset= query params.
 * When `limit` is omitted, returns `limit: undefined` so existing callers
 * receive the full list unchanged.
 */
export function parsePagination(
  query: Record<string, unknown>,
  maxLimit = 100,
): PaginationParams {
  const rawLimit = query.limit;
  const rawOffset = query.offset;

  let limit: number | undefined;
  if (rawLimit !== undefined && rawLimit !== '') {
    const parsed = Number(rawLimit);
    if (Number.isInteger(parsed) && parsed > 0) {
      limit = Math.min(parsed, maxLimit);
    }
  }

  let offset = 0;
  if (rawOffset !== undefined && rawOffset !== '') {
    const parsed = Number(rawOffset);
    if (Number.isInteger(parsed) && parsed >= 0) {
      offset = parsed;
    }
  }

  return { limit, offset };
}
