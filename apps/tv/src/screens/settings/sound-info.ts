/**
 * The "Sound output" diagnostics row: which path the navigation sounds take
 * and how each path is doing, in words – read off the TV after a test.
 */
import type {
  AudioContextPresence,
  ElementClipStatus,
  SoundLabPhase,
  SoundLabStatus,
  UiSoundDiagnostics,
  UiSoundEngineKind,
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

function backendName(t: T, id: UiSoundEngineKind): string {
  switch (id) {
    case 'legacy':
      return t('settingsScreen.uiSoundBackend.legacy');
    case 'webaudio':
      return t('settingsScreen.uiSoundBackend.webaudio');
    default:
      return t('settingsScreen.uiSoundBackend.element');
  }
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
    case 'lab':
      return t('settingsScreen.uiSoundOutput.silenceLab');
    default:
      return t('settingsScreen.uiSoundOutput.silenceMuted');
  }
}

function clipName(t: T, name: ElementClipStatus['name']): string {
  switch (name) {
    case 'move':
      return t('settingsScreen.uiSoundOutput.clipMove');
    case 'select':
      return t('settingsScreen.uiSoundOutput.clipSelect');
    case 'back':
      return t('settingsScreen.uiSoundOutput.clipBack');
    case 'blocked':
      return t('settingsScreen.uiSoundOutput.clipBlocked');
    case 'keepAlive':
      return t('settingsScreen.uiSoundOutput.clipKeepAlive');
    default:
      return t('settingsScreen.uiSoundOutput.clipTestTone');
  }
}

/** Short value on the right of the row, e.g. "Audio Element · ready". */
export function soundOutputSummary(t: T, d: UiSoundDiagnostics): string {
  const name = backendName(t, d.active);
  let status: string | undefined;
  if (
    d.silence === 'player' ||
    d.silence === 'hidden' ||
    d.silence === 'muted' ||
    d.silence === 'lab'
  ) {
    status = t('settingsScreen.uiSoundOutput.muted');
  } else if (d.active === 'legacy') {
    const e = d.legacy?.element;
    if (!e?.created) status = undefined;
    else if (e.broken || e.lastError) status = t('settingsScreen.uiSoundOutput.failed');
    else if (e.loaded < e.total) {
      status = `${t('settingsScreen.uiSoundOutput.loading')} (${String(e.loaded)}/${String(e.total)})`;
    } else status = t('settingsScreen.uiSoundOutput.ready');
  } else if (d.active === 'element') {
    const e = d.element;
    if (e.broken) status = t('settingsScreen.uiSoundOutput.failed');
    else if (!e.created) status = undefined;
    else if (e.lastError) status = t('settingsScreen.uiSoundOutput.failed');
    else if (e.attached === 0) status = t('settingsScreen.uiSoundOutput.released');
    else if (e.loaded < e.total) {
      status = `${t('settingsScreen.uiSoundOutput.loading')} (${String(e.loaded)}/${String(e.total)})`;
    } else status = t('settingsScreen.uiSoundOutput.ready');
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

  // The classic engine reports its own WebAudio path (used by its test tone only).
  const w = d.legacy ? d.legacy.webaudio : d.webaudio;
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

  if (d.legacy) {
    const l = d.legacy.element;
    if (l.broken) parts.push(t('settingsScreen.uiSoundOutput.elementMissing'));
    else if (!l.created) parts.push(t('settingsScreen.uiSoundOutput.legacyElementOff'));
    else {
      parts.push(
        t('settingsScreen.uiSoundOutput.legacyElement', {
          loaded: l.loaded,
          total: l.total,
          kind:
            l.urlKind === 'data'
              ? t('settingsScreen.uiSoundOutput.data')
              : t('settingsScreen.uiSoundOutput.blob'),
        }),
      );
    }
    if (l.lastError) parts.push(t('settingsScreen.uiSoundOutput.error', { name: l.lastError }));
    if (l.keepAlive || w.keepAlive) parts.push(t('settingsScreen.uiSoundOutput.keepAlive'));
    else if (w.state !== null || l.created) {
      parts.push(t('settingsScreen.uiSoundOutput.keepAliveOff'));
    }
    return parts.join(' ');
  }

  const e = d.element;
  if (e.broken) parts.push(t('settingsScreen.uiSoundOutput.elementMissing'));
  else if (!e.created) parts.push(t('settingsScreen.uiSoundOutput.elementOff'));
  else {
    parts.push(
      t('settingsScreen.uiSoundOutput.element', {
        attached: e.attached,
        loaded: e.loaded,
        total: e.total,
        kind:
          e.urlKind === 'data'
            ? t('settingsScreen.uiSoundOutput.data')
            : t('settingsScreen.uiSoundOutput.blob'),
      }),
    );
  }
  for (const clip of e.clips) {
    parts.push(
      t('settingsScreen.uiSoundOutput.clip', {
        name: clipName(t, clip.name),
        states: clip.readyStates.map((s) => (s < 0 ? '–' : String(s))).join('/'),
        via: clip.usableVia
          .map((v) =>
            v === null ? '–' : v === 'timeout' ? t('settingsScreen.uiSoundOutput.viaTimeout') : v,
          )
          .join('/'),
        plays: clip.plays,
        rejects: clip.rejects,
        playing: clip.playing,
        ended: clip.ended,
      }),
    );
  }
  if (e.lastError) parts.push(t('settingsScreen.uiSoundOutput.error', { name: e.lastError }));
  if (e.keepAlive) {
    parts.push(
      e.keepAliveAdvancing === true
        ? t('settingsScreen.uiSoundOutput.keepAliveMoving')
        : e.keepAliveAdvancing === false
          ? t('settingsScreen.uiSoundOutput.keepAliveStuck')
          : t('settingsScreen.uiSoundOutput.keepAlive'),
    );
  } else if (w.keepAlive) {
    parts.push(t('settingsScreen.uiSoundOutput.keepAlive'));
  } else if (w.state !== null || e.created) {
    parts.push(t('settingsScreen.uiSoundOutput.keepAliveOff'));
  }
  return parts.join(' ');
}

function labPhase(t: T, phase: SoundLabPhase): string {
  switch (phase) {
    case 'preparing':
      return t('settingsScreen.soundLab.preparing');
    case 'waiting':
      return t('settingsScreen.soundLab.waiting');
    case 'playing':
      return t('settingsScreen.soundLab.playing');
    case 'ended':
      return t('settingsScreen.soundLab.ended');
    case 'error':
      return t('settingsScreen.soundLab.error', { name: '?' });
    default:
      return t('settingsScreen.soundLab.idle');
  }
}

/** The line under a sound-lab button, e.g. "ended · AudioContext suspended". */
export function soundLabStatusText(t: T, status: SoundLabStatus | undefined): string {
  if (!status) return t('settingsScreen.soundLab.idle');
  const parts: string[] = [
    status.phase === 'error' ||
    (status.error && status.phase !== 'playing' && status.phase !== 'ended')
      ? t('settingsScreen.soundLab.error', { name: status.error ?? '?' })
      : labPhase(t, status.phase),
  ];
  if (status.loaded !== null)
    parts.push(t('settingsScreen.soundLab.loaded', { loaded: status.loaded }));
  if (status.keepAlive !== null) {
    parts.push(t('settingsScreen.soundLab.keepAlive', { phase: labPhase(t, status.keepAlive) }));
  }
  if (status.context !== null) {
    parts.push(
      t('settingsScreen.soundLab.context', { state: audioContextText(t, status.context) }),
    );
  }
  return parts.join(' · ');
}
