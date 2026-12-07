import type { UiSoundDiagnostics } from '@cleanfin/ui';
import { describe, expect, it } from 'vitest';
import { createTranslator } from '../../i18n/translator';
import { soundOutputDetails, soundOutputSummary } from './sound-info';

/** `t` of a translator for that locale. */
function tFor(locale: 'en' | 'de') {
  const translator = createTranslator(locale);
  return translator.t.bind(translator);
}

/** auto on a TV: the audio element played a few sounds, nothing loaded now. */
const base: UiSoundDiagnostics = {
  choice: 'auto',
  active: 'element',
  fallback: false,
  silence: null,
  audioContext: 'none',
  webaudioToneWithElement: null,
  webaudio: {
    created: false,
    broken: false,
    state: null,
    sampleRate: null,
    advancing: null,
    keepAlive: false,
  },
  element: {
    broken: false,
    live: false,
    last: { name: 'move', state: 'ended' },
    plays: 12,
    dropped: 3,
    lastError: null,
  },
};

describe('sound output row', () => {
  it('the audio element: plays, drops, the last sound and whether one is loaded (German)', () => {
    const t = tFor('de');
    expect(soundOutputSummary(t, base)).toBe('Audio-Element · beendet');
    expect(soundOutputDetails(t, base, { visibility: 'visible', documentState: 'visible' })).toBe(
      'Aktiv: Audio-Element (automatisch gewählt). App: im Vordergrund (visibilityState visible). ' +
        'WebAudio: nicht gestartet. AudioContext: keiner. ' +
        'Audio-Element: 12 gespielt, 3 verworfen. Zuletzt: Bewegen beendet. Kein Element geladen.',
    );
    const playing: UiSoundDiagnostics = {
      ...base,
      element: { ...base.element, live: true, last: { name: 'testTone', state: 'playing' } },
    };
    expect(soundOutputSummary(t, playing)).toBe('Audio-Element · spielt');
    expect(soundOutputDetails(t, playing)).toContain(
      'Zuletzt: Testton spielt. Gerade ist ein Element geladen.',
    );
  });

  it('nothing played yet; says why it is silent; the WebAudio test tone', () => {
    const t = tFor('de');
    const fresh: UiSoundDiagnostics = {
      ...base,
      element: { ...base.element, last: null, plays: 0, dropped: 0 },
    };
    expect(soundOutputSummary(t, fresh)).toBe('Audio-Element');
    expect(soundOutputDetails(t, fresh)).toBe(
      'Aktiv: Audio-Element (automatisch gewählt). WebAudio: nicht gestartet. ' +
        'AudioContext: keiner. Audio-Element: noch nichts gespielt.',
    );
    const player: UiSoundDiagnostics = { ...base, silence: 'player' };
    expect(soundOutputSummary(t, player)).toBe('Audio-Element · stumm');
    expect(soundOutputDetails(t, player)).toContain('Stumm: Player ist offen.');
    expect(soundOutputDetails(t, { ...base, silence: 'hidden' })).toContain(
      'Stumm: App im Hintergrund.',
    );
    expect(soundOutputDetails(t, { ...base, silence: 'disabled' })).toContain(
      'Navigationstöne sind aus.',
    );
    const toned: UiSoundDiagnostics = {
      ...base,
      audioContext: 'suspended',
      webaudioToneWithElement: true,
      webaudio: {
        ...base.webaudio,
        created: true,
        state: 'suspended',
        sampleRate: 48000,
        advancing: false,
      },
    };
    const details = soundOutputDetails(t, toned);
    expect(details).toContain(
      'WebAudio: angehalten, 48000 Hz, Uhr steht. AudioContext: angehalten.',
    );
    expect(details).toContain('Letzter WebAudio-Testton: ein Audio-Element spielte dabei.');
    expect(details).toContain('Wachhalte-Signal aus.');
    expect(soundOutputDetails(t, { ...toned, audioContext: 'closed' })).toContain(
      'AudioContext: geschlossen.',
    );
  });

  it('reports an error, the fallback and a stalled WebAudio clock (English)', () => {
    const t = tFor('en');
    const d: UiSoundDiagnostics = {
      ...base,
      fallback: true,
      audioContext: 'running',
      webaudioToneWithElement: false,
      webaudio: {
        ...base.webaudio,
        created: true,
        state: 'running',
        sampleRate: 48000,
        advancing: false,
        keepAlive: true,
      },
      element: {
        ...base.element,
        last: { name: 'select', state: 'error' },
        lastError: 'MediaError 4 (SRC_NOT_SUPPORTED)',
      },
    };
    expect(soundOutputSummary(t, d)).toBe('Audio Element · error');
    expect(soundOutputDetails(t, d)).toBe(
      'Active: Audio Element (chosen automatically). WebAudio did not run here. ' +
        'WebAudio: running, 48000 Hz, clock stopped. AudioContext: running. ' +
        'Last WebAudio test tone: no audio element was playing. ' +
        'Audio element: 12 played, 3 dropped. Last: OK error. ' +
        'Last error: MediaError 4 (SRC_NOT_SUPPORTED). No element loaded. ' +
        'Keep-alive signal playing.',
    );
    const webaudio: UiSoundDiagnostics = { ...d, choice: 'webaudio', active: 'webaudio' };
    expect(soundOutputSummary(t, webaudio)).toBe('WebAudio · clock stopped');
    expect(soundOutputDetails(t, webaudio).startsWith('Active: WebAudio.')).toBe(true);
  });

  it('missing APIs read as not available', () => {
    const t = tFor('en');
    const d: UiSoundDiagnostics = {
      ...base,
      webaudio: { ...base.webaudio, broken: true },
      element: { ...base.element, broken: true, last: null, plays: 0, dropped: 0 },
    };
    expect(soundOutputSummary(t, d)).toBe('Audio Element · error');
    expect(soundOutputDetails(t, d)).toBe(
      'Active: Audio Element (chosen automatically). WebAudio: not available. AudioContext: none. Audio element: not available.',
    );
  });
});
