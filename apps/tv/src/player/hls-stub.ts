// Stand-in for `hls.js/dist/hls.light.mjs` in the webOS build (`vite build
// --mode webos`, see vite.config.ts): webOS plays HLS in its native pipeline,
// so the ~40 % of the bundle hls.js would take is left out. `isSupported()` is
// false, so `hlsJsFactory` is never used; constructing it is a bug.
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- mirrors the hls.js class shape
export default class HlsStub {
  static isSupported(): boolean {
    return false;
  }

  static readonly Events = {} as Record<string, string>;
  static readonly ErrorTypes = {} as Record<string, string>;

  constructor() {
    throw new Error('hls.js is not part of this build');
  }
}
