import type { UiSoundDiagnostics } from '@cleanfin/ui';
import { describe, expect, it } from 'vitest';
import { createTranslator } from '../../i18n/translator';
import { soundOutputDetails, soundOutputSummary } from './sound-info';

/** `t` of a translator for that locale. */
function tFor(locale: 'en' | 'de') {
  const translator = createTranslator(locale);
  return translator.t.bind(translator);
}

const base: UiSoundDiagnostics = {
  choice: 'auto',
  active: 'element',
  fallback: false,
  webaudio: {
    created: false,
    broken: false,
    state: null,
    sampleRate: null,
    advancing: null,
    keepAlive: false,
  },
  element: {
    created: true,
    broken: false,
    loaded: 4,
    total: 4,
    urlKind: 'blob',
    lastError: null,
    keepAlive: true,
  },
};

describe('sound output row', () => {
  it('says which path is active and how both paths are doing (German)', () => {
    const t = tFor('de');
    expect(soundOutputSummary(t, base)).toBe('Audio-Element · bereit');
    expect(soundOutputDetails(t, base)).toBe(
      'Aktiv: Audio-Element (automatisch gewählt). WebAudio: nicht gestartet. ' +
        'Audio-Element: 4 von 4 Tönen geladen (Blob-URL). Wachhalte-Signal an.',
    );
  });

  it('reports a stalled WebAudio clock, the fallback and the last play() error (English)', () => {
    const t = tFor('en');
    const d: UiSoundDiagnostics = {
      ...base,
      fallback: true,
      webaudio: {
        ...base.webaudio,
        created: true,
        state: 'running',
        sampleRate: 48000,
        advancing: false,
      },
      element: { ...base.element, loaded: 2, urlKind: 'data', lastError: 'NotAllowedError' },
    };
    expect(soundOutputSummary(t, d)).toBe('Audio Element · error');
    expect(soundOutputDetails(t, d)).toBe(
      'Active: Audio Element (chosen automatically). WebAudio did not run here. ' +
        'WebAudio: running, 48000 Hz, clock stopped. ' +
        'Audio element: 2 of 4 sounds loaded (data URI). Last error: NotAllowedError. ' +
        'Keep-alive signal on.',
    );
    const webaudio: UiSoundDiagnostics = { ...d, choice: 'webaudio', active: 'webaudio' };
    expect(soundOutputSummary(t, webaudio)).toBe('WebAudio · clock stopped');
    expect(soundOutputDetails(t, webaudio).startsWith('Active: WebAudio.')).toBe(true);
    const loading: UiSoundDiagnostics = { ...d, element: { ...d.element, lastError: null } };
    expect(soundOutputSummary(t, loading)).toBe('Audio Element · loading (2/4)');
  });

  it('missing APIs read as not available', () => {
    const t = tFor('en');
    const d: UiSoundDiagnostics = {
      ...base,
      webaudio: { ...base.webaudio, broken: true },
      element: { ...base.element, created: false, broken: true, keepAlive: false },
    };
    expect(soundOutputSummary(t, d)).toBe('Audio Element · error');
    expect(soundOutputDetails(t, d)).toBe(
      'Active: Audio Element (chosen automatically). WebAudio: not available. Audio element: not available.',
    );
  });
});
