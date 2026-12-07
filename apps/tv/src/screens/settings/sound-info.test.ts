import type { UiSoundDiagnostics } from '@cleanfin/ui';
import { describe, expect, it } from 'vitest';
import { createTranslator } from '../../i18n/translator';
import { soundLabStatusText, soundOutputDetails, soundOutputSummary } from './sound-info';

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
  legacy: null,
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
    urlKind: 'blob',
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
        'Audio-Element: Quellen belegt: 11, 4 von 4 Tönen bereit (Blob-URL). ' +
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
        urlKind: 'data',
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
        'Audio element: sources held: 11, 4 of 4 sounds ready (data URI). ' +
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

  it('auto on a TV = Klassisch: its elements, the keep-alive and no AudioContext (German)', () => {
    const t = tFor('de');
    const classicElement = {
      created: true,
      broken: false,
      loaded: 4,
      total: 4,
      urlKind: 'blob' as const,
      lastError: null,
      keepAlive: true,
    };
    const classic: UiSoundDiagnostics = {
      ...base,
      active: 'legacy',
      webaudio: base.webaudio,
      element: { ...base.element, created: false, attached: 0, clips: [] },
      legacy: { element: classicElement, webaudio: base.webaudio },
    };
    expect(soundOutputSummary(t, classic)).toBe('Klassisch · bereit');
    expect(
      soundOutputDetails(t, classic, { visibility: 'visible', documentState: 'visible' }),
    ).toBe(
      'Aktiv: Klassisch (automatisch gewählt). App: im Vordergrund (visibilityState visible). ' +
        'WebAudio: nicht gestartet. AudioContext: keiner. ' +
        'Klassisch: 4 von 4 Tönen geladen (Blob-URL). Wachhalte-Signal spielt.',
    );
    // Its WebAudio test tone created a context; switching away closed it.
    const toned: UiSoundDiagnostics = {
      ...classic,
      choice: 'legacy',
      audioContext: 'suspended',
      legacy: {
        element: { ...classicElement, loaded: 2, lastError: 'NotAllowedError' },
        webaudio: {
          ...base.webaudio,
          created: true,
          state: 'suspended',
          sampleRate: 48000,
          advancing: false,
        },
      },
    };
    expect(soundOutputSummary(t, toned)).toBe('Klassisch · Fehler');
    expect(soundOutputDetails(t, toned)).toBe(
      'Aktiv: Klassisch. WebAudio: angehalten, 48000 Hz, Uhr steht. AudioContext: angehalten. ' +
        'Klassisch: 2 von 4 Tönen geladen (Blob-URL). Letzter Fehler: NotAllowedError. ' +
        'Wachhalte-Signal spielt.',
    );
    expect(soundOutputDetails(t, { ...toned, audioContext: 'closed' })).toContain(
      'AudioContext: geschlossen.',
    );
    expect(soundOutputDetails(t, { ...toned, silence: 'lab' })).toContain(
      'Stumm: Ton-Labor ist offen.',
    );
    expect(soundOutputSummary(t, { ...toned, silence: 'lab' })).toBe('Klassisch · stumm');
  });

  it('sound lab: the line under each button', () => {
    const t = tFor('de');
    const idle = {
      phase: 'idle' as const,
      error: null,
      context: null,
      keepAlive: null,
      loaded: null,
    };
    expect(soundLabStatusText(t, undefined)).toBe('noch nicht gespielt');
    expect(soundLabStatusText(t, { ...idle, phase: 'waiting' })).toBe('wartet');
    expect(soundLabStatusText(t, { ...idle, phase: 'ended', context: 'suspended' })).toBe(
      'beendet · AudioContext angehalten',
    );
    expect(soundLabStatusText(t, { ...idle, phase: 'error', error: 'NotAllowedError' })).toBe(
      'Fehler: NotAllowedError',
    );
    expect(
      soundLabStatusText(t, {
        ...idle,
        phase: 'playing',
        keepAlive: 'playing',
        context: 'running',
      }),
    ).toBe('spielt · Wachhalte-Element spielt · AudioContext läuft');
    expect(soundLabStatusText(t, { ...idle, phase: 'preparing', loaded: 7 })).toBe(
      'bereitet vor · 7/10 geladen',
    );
    const en = tFor('en');
    expect(soundLabStatusText(en, { ...idle, phase: 'ended', context: 'none' })).toBe(
      'ended · AudioContext none',
    );
  });
});
