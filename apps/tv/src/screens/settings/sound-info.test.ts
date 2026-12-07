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
    attached: 5,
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
        'Audio-Element: Quellen belegt: 5, 4 von 4 Tönen geladen (Blob-URL). Wachhalte-Signal spielt.',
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
        'Audio element: sources held: 5, 2 of 4 sounds loaded (data URI). ' +
        'Last error: NotAllowedError. Keep-alive signal playing.',
    );
    const webaudio: UiSoundDiagnostics = { ...d, choice: 'webaudio', active: 'webaudio' };
    expect(soundOutputSummary(t, webaudio)).toBe('WebAudio · clock stopped');
    expect(soundOutputDetails(t, webaudio).startsWith('Active: WebAudio.')).toBe(true);
    const lazy: UiSoundDiagnostics = { ...d, element: { ...d.element, lastError: null } };
    expect(soundOutputSummary(t, lazy)).toBe('Audio Element · ready');
  });

  it('shows elements released while muted, so video gets every media pipeline', () => {
    const t = tFor('de');
    const muted: UiSoundDiagnostics = {
      ...base,
      element: { ...base.element, loaded: 0, attached: 0, keepAlive: false },
    };
    expect(soundOutputSummary(t, muted)).toBe('Audio-Element · freigegeben');
    expect(soundOutputDetails(t, muted)).toBe(
      'Aktiv: Audio-Element (automatisch gewählt). WebAudio: nicht gestartet. ' +
        'Audio-Element: Quellen belegt: 0, 0 von 4 Tönen geladen (Blob-URL). Wachhalte-Signal aus.',
    );
    const failed: UiSoundDiagnostics = {
      ...muted,
      element: { ...muted.element, lastError: 'MediaError 3 (DECODE)' },
    };
    expect(soundOutputSummary(t, failed)).toBe('Audio-Element · Fehler');
    expect(soundOutputDetails(t, failed)).toContain('Letzter Fehler: MediaError 3 (DECODE).');
  });

  it('auto on a TV: WebAudio runs, no audio element exists (German)', () => {
    const t = tFor('de');
    const d: UiSoundDiagnostics = {
      choice: 'auto',
      active: 'webaudio',
      fallback: false,
      webaudio: {
        created: true,
        broken: false,
        state: 'running',
        sampleRate: 48000,
        advancing: true,
        keepAlive: true,
      },
      element: {
        created: false,
        broken: false,
        loaded: 0,
        total: 4,
        attached: 0,
        urlKind: 'blob',
        lastError: null,
        keepAlive: false,
      },
    };
    expect(soundOutputSummary(t, d)).toBe('WebAudio · läuft');
    expect(soundOutputDetails(t, d)).toBe(
      'Aktiv: WebAudio (automatisch gewählt). WebAudio: läuft, 48000 Hz, Uhr läuft. ' +
        'Audio-Element: nicht gestartet. Wachhalte-Signal spielt.',
    );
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
