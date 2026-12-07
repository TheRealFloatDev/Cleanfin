/**
 * The "Sound output" diagnostics row: which path the navigation sounds take
 * and how each path is doing, in words – read off the TV after a test.
 */
import type { UiSoundBackendId, UiSoundDiagnostics } from '@cleanfin/ui';
import type { I18n } from '../../i18n';

type T = I18n['t'];

function backendName(t: T, id: UiSoundBackendId): string {
  return id === 'webaudio'
    ? t('settingsScreen.uiSoundBackend.webaudio')
    : t('settingsScreen.uiSoundBackend.element');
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

/** Short value on the right of the row, e.g. "Audio Element · ready". */
export function soundOutputSummary(t: T, d: UiSoundDiagnostics): string {
  const name = backendName(t, d.active);
  let status: string | undefined;
  if (d.active === 'element') {
    const e = d.element;
    if (e.broken) status = t('settingsScreen.uiSoundOutput.failed');
    else if (!e.created) status = undefined;
    else if (e.lastError) status = t('settingsScreen.uiSoundOutput.failed');
    // Sounds load lazily on TVs, so "loaded" says little; what matters for
    // video playback is whether any element still holds a media pipeline.
    else if (e.attached === 0) status = t('settingsScreen.uiSoundOutput.released');
    else status = t('settingsScreen.uiSoundOutput.ready');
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
export function soundOutputDetails(t: T, d: UiSoundDiagnostics): string {
  const parts: string[] = [];
  const name = backendName(t, d.active);
  parts.push(
    d.choice === 'auto'
      ? t('settingsScreen.uiSoundOutput.activeAuto', { backend: name })
      : t('settingsScreen.uiSoundOutput.active', { backend: name }),
  );
  if (d.fallback) parts.push(t('settingsScreen.uiSoundOutput.fallback'));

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
  if (e.lastError) parts.push(t('settingsScreen.uiSoundOutput.error', { name: e.lastError }));
  if (w.keepAlive || e.keepAlive) parts.push(t('settingsScreen.uiSoundOutput.keepAlive'));
  else if (w.state !== null || e.created) {
    parts.push(t('settingsScreen.uiSoundOutput.keepAliveOff'));
  }
  return parts.join(' ');
}
