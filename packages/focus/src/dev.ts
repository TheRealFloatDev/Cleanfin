/**
 * `true` in development and tests (Vite / Vitest), `false` in production
 * builds: Vite replaces `import.meta.env.DEV` with `false` and the minifier
 * drops every `if (DEV) …` branch. Outside Vite (`import.meta.env` undefined,
 * e.g. plain Node) it is `false` as well.
 */
export const DEV: boolean = typeof import.meta.env === 'object' && import.meta.env.DEV;

/** Development-only warning for silent misuse. Call only inside `if (DEV)`. */
export function devWarn(message: string): void {
  console.warn(`[@cleanfin/focus] ${message}`);
}
