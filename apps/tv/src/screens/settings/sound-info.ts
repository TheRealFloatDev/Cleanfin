/**
 * The "Sound output" diagnostics row: which path the navigation sounds take
 * and how each path is doing, in words – read off the TV after a test.
 */
import type {
  AudioContextPresence,
  ElementPlayState,
  ElementSoundName,
  UiSoundBackendId,
  UiSoundDiagnostics,
  UiSoundSilence,
} from '@cleanfin/ui';
import type { I18n } from '../../i18n';

type T = I18n['t'];

/** What the app knows about its own visibility (read next to the engine's diagnostics). */
export interface SoundOutputEnvironment {
  /** The platform's visibility signal (what mutes the sounds). */
  readonly visibility: 'visible' | 'hidden';
  /** `document.visibilityState` as the browser reports it. */
  readonly documentState: string;
}

/** The engine's diagnostics plus the app's visibility, as the settings screen polls them. */
export type SoundOutputInfo = UiSoundDiagnostics & { readonly env?: SoundOutputEnvironment };

function backendName(t: T, id: UiSoundBackendId): string {
  return id === 'webaudio'
    ? t('settingsScreen.uiSoundBackend.webaudio')
    : t('settingsScreen.uiSoundBackend.element');
}

/** Whether an `AudioContext` exists: keiner / läuft / angehalten / geschlossen. */
export function audioContextText(t: T, presence: AudioContextPresence): string {
  return presence === 'none'
    ? t('settingsScreen.uiSoundOutput.contextNone')
    : contextState(t, presence);
}

function contextState(t: T, state: string): string {
  switch (state) {
    case 'running':
      return t('settingsScreen.uiSoundOutput.running');
    case 'suspended':
      return t('settingsScreen.uiSoundOutput.suspended');
    case 'closed':
      return t('settingsScreen.uiSoundOutput.closed');
    default:
      return state;
  }
}

function silenceText(t: T, silence: UiSoundSilence): string {
  switch (silence) {
    case 'player':
      return t('settingsScreen.uiSoundOutput.silencePlayer');
    case 'hidden':
      return t('settingsScreen.uiSoundOutput.silenceHidden');
    case 'disabled':
      return t('settingsScreen.uiSoundOutput.silenceDisabled');
    default:
      return t('settingsScreen.uiSoundOutput.silenceMuted');
  }
}

function soundName(t: T, name: ElementSoundName): string {
  switch (name) {
    case 'move':
      return t('settingsScreen.uiSoundOutput.clipMove');
    case 'select':
      return t('settingsScreen.uiSoundOutput.clipSelect');
    case 'back':
      return t('settingsScreen.uiSoundOutput.clipBack');
    case 'blocked':
      return t('settingsScreen.uiSoundOutput.clipBlocked');
    default:
      return t('settingsScreen.uiSoundOutput.clipTestTone');
  }
}

function playState(t: T, state: ElementPlayState): string {
  switch (state) {
    case 'started':
      return t('settingsScreen.uiSoundOutput.stateStarted');
    case 'playing':
      return t('settingsScreen.uiSoundOutput.statePlaying');
    case 'ended':
      return t('settingsScreen.uiSoundOutput.stateEnded');
    default:
      return t('settingsScreen.uiSoundOutput.stateError');
  }
}

/** Short value on the right of the row, e.g. "Audio Element · ended". */
export function soundOutputSummary(t: T, d: UiSoundDiagnostics): string {
  const name = backendName(t, d.active);
  let status: string | undefined;
  if (d.silence === 'player' || d.silence === 'hidden' || d.silence === 'muted') {
    status = t('settingsScreen.uiSoundOutput.muted');
  } else if (d.active === 'element') {
    const e = d.element;
    if (e.broken) status = t('settingsScreen.uiSoundOutput.failed');
    else if (e.last) status = playState(t, e.last.state);
  } else {
    const w = d.webaudio;
    if (w.broken) status = t('settingsScreen.uiSoundOutput.failed');
    else if (w.state === null) status = undefined;
    else if (w.state === 'running' && w.advancing === false) {
      status = t('settingsScreen.uiSoundOutput.stalled');
    } else status = contextState(t, w.state);
  }
  return status ? `${name} · ${status}` : name;
}

/** The full picture for the left pane. */
export function soundOutputDetails(
  t: T,
  d: UiSoundDiagnostics,
  env?: SoundOutputEnvironment,
): string {
  const parts: string[] = [];
  const name = backendName(t, d.active);
  parts.push(
    d.choice === 'auto'
      ? t('settingsScreen.uiSoundOutput.activeAuto', { backend: name })
      : t('settingsScreen.uiSoundOutput.active', { backend: name }),
  );
  if (d.fallback) parts.push(t('settingsScreen.uiSoundOutput.fallback'));
  if (d.silence) parts.push(silenceText(t, d.silence));
  if (env) {
    parts.push(
      t('settingsScreen.uiSoundOutput.app', {
        state:
          env.visibility === 'hidden'
            ? t('settingsScreen.uiSoundOutput.appHidden')
            : t('settingsScreen.uiSoundOutput.appVisible'),
        raw: env.documentState,
      }),
    );
  }

  const w = d.webaudio;
  if (w.broken) parts.push(t('settingsScreen.uiSoundOutput.webaudioMissing'));
  else if (w.state === null) parts.push(t('settingsScreen.uiSoundOutput.webaudioOff'));
  else {
    const clock =
      w.advancing === null
        ? t('settingsScreen.uiSoundOutput.clockUnknown')
        : w.advancing
          ? t('settingsScreen.uiSoundOutput.clockMoving')
          : t('settingsScreen.uiSoundOutput.clockStopped');
    parts.push(
      t('settingsScreen.uiSoundOutput.webaudio', {
        state: contextState(t, w.state),
        rate: String(w.sampleRate ?? 0),
        clock,
      }),
    );
  }
  parts.push(
    t('settingsScreen.uiSoundOutput.context', { state: audioContextText(t, d.audioContext) }),
  );
  if (d.webaudioToneWithElement !== null) {
    parts.push(
      d.webaudioToneWithElement
        ? t('settingsScreen.uiSoundOutput.webaudioToneWithElement')
        : t('settingsScreen.uiSoundOutput.webaudioToneAlone'),
    );
  }

  const e = d.element;
  if (e.broken) parts.push(t('settingsScreen.uiSoundOutput.elementMissing'));
  else if (e.plays === 0 && e.dropped === 0) {
    parts.push(t('settingsScreen.uiSoundOutput.elementOff'));
  } else {
    parts.push(t('settingsScreen.uiSoundOutput.element', { plays: e.plays, dropped: e.dropped }));
  }
  if (e.last) {
    parts.push(
      t('settingsScreen.uiSoundOutput.elementLast', {
        name: soundName(t, e.last.name),
        state: playState(t, e.last.state),
      }),
    );
  }
  if (e.lastError) parts.push(t('settingsScreen.uiSoundOutput.error', { name: e.lastError }));
  if (e.plays > 0) {
    parts.push(
      e.live
        ? t('settingsScreen.uiSoundOutput.elementLive')
        : t('settingsScreen.uiSoundOutput.elementIdle'),
    );
  }
  // WebAudio's keep-alive (the element backend has none).
  if (w.keepAlive) parts.push(t('settingsScreen.uiSoundOutput.keepAlive'));
  else if (w.state !== null) parts.push(t('settingsScreen.uiSoundOutput.keepAliveOff'));
  return parts.join(' ');
}
