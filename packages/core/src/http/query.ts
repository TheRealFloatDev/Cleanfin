/** A query-string value. Arrays are joined with `,` (Jellyfin's list format). */
export type QueryValue =
  string | number | boolean | readonly (string | number)[] | null | undefined;

/** Query parameters; `null`/`undefined` and empty arrays are omitted. */
export type QueryParams = Readonly<Record<string, QueryValue>>;

/** Serialises `params` to `a=1&b=x%2Cy` (no leading `?`). */
export function toQueryString(params: QueryParams | undefined): string {
  if (!params) return '';
  const search = new URLSearchParams();
  for (const key of Object.keys(params)) {
    const value = params[key];
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      if (value.length === 0) continue;
      search.append(key, value.join(','));
    } else {
      search.append(key, String(value));
    }
  }
  return search.toString();
}

/** Joins `base` (no trailing slash), `path` and optional query. */
export function joinUrl(base: string, path: string, params?: QueryParams): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const query = toQueryString(params);
  if (!query) return base + normalizedPath;
  return `${base}${normalizedPath}${normalizedPath.includes('?') ? '&' : '?'}${query}`;
}
