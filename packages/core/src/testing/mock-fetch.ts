// Test helper (not exported from the package): a scriptable `fetch` mock.
import type { FetchFn } from '../http/client';

export interface RecordedRequest {
  readonly method: string;
  readonly url: URL;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

type Responder = (request: RecordedRequest) => Response | Promise<Response>;

interface Route {
  readonly method: string;
  readonly matcher: RegExp | string;
  readonly responder: Responder;
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function empty(status = 204): Response {
  return new Response(null, { status });
}

/**
 * `fetch` mock: register routes with `on(method, pathOrRegex, responder)`;
 * a string matches the URL pathname exactly. Unmatched requests answer 404.
 */
export function createMockFetch() {
  const routes: Route[] = [];
  const requests: RecordedRequest[] = [];

  const fetchFn: FetchFn = async (input, init = {}) => {
    const headers: Record<string, string> = {};
    const rawHeaders = (init.headers ?? {}) as Record<string, string>;
    for (const key of Object.keys(rawHeaders)) headers[key.toLowerCase()] = rawHeaders[key] ?? '';
    const request: RecordedRequest = {
      method: init.method ?? 'GET',
      url: new URL(input),
      headers,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    requests.push(request);
    if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const route = routes.find(
      (r) =>
        r.method === request.method &&
        (typeof r.matcher === 'string'
          ? r.matcher === request.url.pathname
          : r.matcher.test(request.url.pathname + request.url.search)),
    );
    if (!route) return new Response('not found', { status: 404 });
    const signal = init.signal;
    const response = route.responder(request);
    if (!signal) return response;
    // Honour aborts while the responder is pending.
    return new Promise<Response>((resolve, reject) => {
      signal.addEventListener('abort', () => {
        reject(new DOMException('Aborted', 'AbortError'));
      });
      Promise.resolve(response).then(resolve, reject);
    });
  };

  return {
    fetch: fetchFn,
    requests,
    on(method: string, matcher: RegExp | string, responder: unknown) {
      const fn: Responder =
        typeof responder === 'function'
          ? (responder as Responder)
          : responder instanceof Response
            ? () => responder.clone()
            : () => json(responder);
      routes.push({ method, matcher, responder: fn });
      return this;
    },
    /** Last request to `pathname`. */
    last(pathname: string): RecordedRequest | undefined {
      return [...requests].reverse().find((r) => r.url.pathname === pathname);
    },
  };
}

export const TEST_DEVICE = { deviceName: 'Test TV', deviceId: 'device-1' };
export const TEST_CLIENT = { name: 'Cleanfin', version: '1.2.3' };
