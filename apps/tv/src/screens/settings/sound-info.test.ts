import type { UiSoundDiagnostics } from '@cleanfin/ui';
import { describe, expect, it } from 'vitest';
import { createTranslator } from '../../i18n/translator';
import { soundOutputDetails, soundOutputSummary } from './sound-info';

/** `t` of a translator for that locale. */
function tFor(locale: 'en' | 'de') {
  const translator = createTranslator(locale);
  return translator.t.bind(translator);
}

/** auto in a browser that fell back to the element pool: loaded, keep-alive running. */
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
    created: true,
    broken: false,
    loaded: 4,
    total: 4,
    attached: 11,
    lastError: null,
    keepAlive: true,
    keepAliveAdvancing: true,
    clips: [
      {
        name: 'move',
        readyStates: [4, 4, 4, 4],
        usableVia: ['canplaythrough', 'canplaythrough', 'timeout', 'readyState'],
        plays: 7,
        rejects: 0,
        playing: 7,
        ended: 6,
      },
      {
        name: 'keepAlive',
        readyStates: [4],
        usableVia: ['loadeddata'],
        plays: 1,
        rejects: 2,
        playing: 1,
        ended: 0,
      },
    ],
  },
};

describe('sound output row', () => {
  it('the audio element with every element, count and the keep-alive (German)', () => {
    const t = tFor('de');
    expect(soundOutputSummary(t, base)).toBe('Audio-Element · bereit');
    expect(soundOutputDetails(t, base, { visibility: 'visible', documentState: 'visible' })).toBe(
      'Aktiv: Audio-Element (automatisch gewählt). App: im Vordergrund (visibilityState visible). ' +
        'WebAudio: nicht gestartet. AudioContext: keiner. ' +
        'Audio-Element: Quellen belegt: 11, 4 von 4 Tönen bereit. ' +
        'Bewegen: readyState 4/4/4/4, bereit durch canplaythrough/canplaythrough/Zeitablauf/readyState, ' +
        'play() 7 (abgelehnt 0), playing 7, ended 6. ' +
        'Wachhalten: readyState 4, bereit durch loadeddata, play() 1 (abgelehnt 2), playing 1, ended 0. ' +
        'Wachhalte-Signal spielt, Zeit läuft.',
    );
  });

  it('says why it is silent, a stuck keep-alive, loading elements and the WebAudio test tone', () => {
    const t = tFor('de');
    const player: UiSoundDiagnostics = {
      ...base,
      silence: 'player',
      element: { ...base.element, attached: 0, loaded: 0, keepAlive: false, clips: [] },
    };
    expect(soundOutputSummary(t, player)).toBe('Audio-Element · stumm');
    expect(soundOutputDetails(t, player)).toContain('Stumm: Player ist offen.');
    expect(soundOutputDetails(t, { ...player, silence: 'hidden' })).toContain(
      'Stumm: App im Hintergrund.',
    );
    expect(soundOutputDetails(t, { ...player, silence: 'disabled' })).toContain(
      'Navigationstöne sind aus.',
    );
    const loading: UiSoundDiagnostics = {
      ...base,
      element: {
        ...base.element,
        loaded: 2,
        keepAliveAdvancing: false,
        clips: [
          {
            name: 'move',
            readyStates: [4, 1, -1, 0],
            usableVia: ['canplay', null, null, null],
            plays: 0,
            rejects: 0,
            playing: 0,
            ended: 0,
          },
        ],
      },
      webaudioToneWithElement: true,
    };
    expect(soundOutputSummary(t, loading)).toBe('Audio-Element · lädt (2/4)');
    const details = soundOutputDetails(t, loading);
    expect(details).toContain(
      'Bewegen: readyState 4/1/–/0, bereit durch canplay/–/–/–, play() 0 (abgelehnt 0), playing 0, ended 0.',
    );
    expect(details).toContain('Wachhalte-Signal nicht pausiert, aber seine Zeit steht.');
    expect(details).toContain('Letzter WebAudio-Testton: ein Audio-Element spielte dabei.');
    const released: UiSoundDiagnostics = {
      ...base,
      element: { ...base.element, attached: 0, keepAlive: false },
    };
    expect(soundOutputSummary(t, released)).toBe('Audio-Element · freigegeben');
    expect(soundOutputDetails(t, released)).toContain('Wachhalte-Signal aus.');
  });

  it('reports a stalled WebAudio clock, the fallback and the last error (English)', () => {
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
      },
      element: {
        ...base.element,
        lastError: 'MediaError 4 (SRC_NOT_SUPPORTED)',
        keepAliveAdvancing: null,
        clips: [],
      },
    };
    expect(soundOutputSummary(t, d)).toBe('Audio Element · error');
    expect(soundOutputDetails(t, d)).toBe(
      'Active: Audio Element (chosen automatically). WebAudio did not run here. ' +
        'WebAudio: running, 48000 Hz, clock stopped. AudioContext: running. ' +
        'Last WebAudio test tone: no audio element was playing. ' +
        'Audio element: sources held: 11, 4 of 4 sounds ready. ' +
        'Last error: MediaError 4 (SRC_NOT_SUPPORTED). Keep-alive signal playing.',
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
      element: { ...base.element, created: false, broken: true, keepAlive: false, clips: [] },
    };
    expect(soundOutputSummary(t, d)).toBe('Audio Element · error');
    expect(soundOutputDetails(t, d)).toBe(
      'Active: Audio Element (chosen automatically). WebAudio: not available. AudioContext: none. Audio element: not available.',
    );
  });

  it('auto on a TV: the audio elements, no AudioContext; a WebAudio test tone shows up (German)', () => {
    const t = tFor('de');
    const tv: UiSoundDiagnostics = {
      ...base,
      element: { ...base.element, keepAliveAdvancing: null, clips: [] },
    };
    expect(soundOutputSummary(t, tv)).toBe('Audio-Element · bereit');
    expect(soundOutputDetails(t, tv)).toBe(
      'Aktiv: Audio-Element (automatisch gewählt). WebAudio: nicht gestartet. AudioContext: keiner. ' +
        'Audio-Element: Quellen belegt: 11, 4 von 4 Tönen bereit. Wachhalte-Signal spielt.',
    );
    const toned: UiSoundDiagnostics = {
      ...tv,
      audioContext: 'suspended',
      webaudio: {
        ...base.webaudio,
        created: true,
        state: 'suspended',
        sampleRate: 48000,
        advancing: false,
      },
    };
    expect(soundOutputDetails(t, toned)).toContain(
      'WebAudio: angehalten, 48000 Hz, Uhr steht. AudioContext: angehalten.',
    );
    expect(soundOutputDetails(t, { ...toned, audioContext: 'closed' })).toContain(
      'AudioContext: geschlossen.',
    );
  });
});
