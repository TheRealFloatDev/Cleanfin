/**
 * Test environment: jsdom has no media playback (`load()` / `play()` only
 * log "not implemented"). The app-wide navigation-sound engine uses audio
 * elements where WebAudio is missing (as in jsdom), so give them quiet
 * no-op implementations.
 */
const media = HTMLMediaElement.prototype;
Object.defineProperty(media, 'load', { configurable: true, value: () => undefined });
Object.defineProperty(media, 'pause', { configurable: true, value: () => undefined });
Object.defineProperty(media, 'play', { configurable: true, value: () => Promise.resolve() });
