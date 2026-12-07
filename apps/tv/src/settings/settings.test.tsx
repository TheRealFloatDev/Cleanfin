import type { KeyValueStorage } from '@cleanfin/core';
import { isReducedMotion, REDUCED_MOTION_ATTRIBUTE } from '@cleanfin/ui';
import { createComputed, createRoot } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, describe, expect, it } from 'vitest';
import { SettingsProvider } from './context';
import {
  applyPatch,
  capabilitiesDiffer,
  capabilityOverridesFrom,
  DEFAULT_SETTINGS,
  parseSettings,
  serializeSettings,
  SETTINGS_STORAGE_KEY,
  type SettingsMigration,
} from './model';
import { createSettingsStore, peekSettings } from './store';

function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage & {
  data: Map<string, string>;
  writes: number;
} {
  const data = new Map(Object.entries(initial));
  const storage = {
    data,
    writes: 0,
    get: (key: string) => data.get(key) ?? null,
    set: (key: string, value: string) => {
      storage.writes++;
      data.set(key, value);
    },
    remove: (key: string) => {
      data.delete(key);
    },
  };
  return storage;
}

const stored = (settings: unknown, version = 2): Record<string, string> => ({
  [SETTINGS_STORAGE_KEY]: JSON.stringify({ version, settings }),
});

describe('settings model', () => {
  it('uses the defaults when nothing is stored', () => {
    expect(parseSettings(null)).toEqual({ settings: DEFAULT_SETTINGS, status: 'ok' });
    expect(DEFAULT_SETTINGS.themeMusic).toBe(false);
    expect(DEFAULT_SETTINGS.stillWatching).toBe(3);
    expect(DEFAULT_SETTINGS.subtitleStyle).toEqual({
      size: 'medium',
      color: 'white',
      background: 'shadow',
      position: 'low',
    });
    expect(DEFAULT_SETTINGS.advanced).toEqual({
      dolbyVisionMkv: 'remux',
      codecs: { hevc: 'auto', av1: 'auto', ac3: 'auto', eac3: 'auto', dts: 'auto', truehd: 'auto' },
      passthrough: true,
      autoSelectBurnIn: false,
      statsOverlay: false,
      rebufferSeconds: 0,
      uiSoundBackend: 'auto',
    });
  });

  it('accepts only the offered sound backends (default auto)', () => {
    const read = (value: unknown) =>
      parseSettings(
        JSON.stringify({ version: 2, settings: { advanced: { uiSoundBackend: value } } }),
      );
    for (const ok of ['auto', 'webaudio', 'element'] as const) {
      expect(read(ok)).toMatchObject({
        status: 'ok',
        settings: { advanced: { uiSoundBackend: ok } },
      });
    }
    for (const bad of ['html', 'classic', 1, null, true]) {
      expect(read(bad)).toMatchObject({
        status: 'repaired',
        settings: { advanced: { uiSoundBackend: 'auto' } },
      });
    }
    const patched = applyPatch(DEFAULT_SETTINGS, { advanced: { uiSoundBackend: 'element' } });
    expect(patched.advanced.uiSoundBackend).toBe('element');
    expect(
      applyPatch(patched, { advanced: { uiSoundBackend: 'nope' as 'auto' } }).advanced
        .uiSoundBackend,
    ).toBe('element');
  });

  it('reads a stored `legacy` (the former „Klassisch") as `auto`', () => {
    const stored = JSON.stringify({
      version: 2,
      settings: { uiSounds: true, advanced: { uiSoundBackend: 'legacy' } },
    });
    expect(parseSettings(stored)).toMatchObject({
      status: 'ok',
      settings: { uiSounds: true, advanced: { uiSoundBackend: 'auto' } },
    });
    const patched = applyPatch(
      {
        ...DEFAULT_SETTINGS,
        advanced: { ...DEFAULT_SETTINGS.advanced, uiSoundBackend: 'element' },
      },
      { advanced: { uiSoundBackend: 'legacy' as 'auto' } },
    );
    expect(patched.advanced.uiSoundBackend).toBe('auto');
  });

  it('accepts only the offered buffer-after-stall values', () => {
    const read = (value: unknown) =>
      parseSettings(
        JSON.stringify({ version: 2, settings: { advanced: { rebufferSeconds: value } } }),
      );
    expect(read(20).settings.advanced.rebufferSeconds).toBe(20);
    expect(read(20).status).toBe('ok');
    for (const bad of [15, '10', -10, null]) {
      expect(read(bad)).toMatchObject({
        status: 'repaired',
        settings: { advanced: { rebufferSeconds: 0 } },
      });
    }
    expect(
      applyPatch(DEFAULT_SETTINGS, { advanced: { rebufferSeconds: 30 } }).advanced.rebufferSeconds,
    ).toBe(30);
  });

  it('round-trips through JSON', () => {
    const custom = { ...DEFAULT_SETTINGS, language: 'de' as const, maxBitrate: 40_000_000 };
    expect(parseSettings(serializeSettings(custom))).toEqual({ settings: custom, status: 'ok' });
  });

  it('survives broken data', () => {
    expect(parseSettings('{not json').status).toBe('repaired');
    expect(parseSettings('[]').settings).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('"x"').status).toBe('repaired');
    expect(parseSettings(JSON.stringify({ version: 'x' })).status).toBe('repaired');
    expect(parseSettings(JSON.stringify({ version: 1, settings: 5 })).status).toBe('repaired');
  });

  it('keeps valid fields and resets only invalid ones', () => {
    const parsed = parseSettings(
      JSON.stringify({
        version: 2,
        settings: {
          language: 'de',
          themeMusic: 'yes',
          maxBitrate: -1,
          stillWatching: 5,
          subtitleStyle: { size: 'large', background: 'neon', color: 'pink' },
          advanced: { codecs: { dts: 'on', av1: 'maybe' }, dolbyVisionMkv: 'magic' },
          audioLanguage: 'deu',
          subtitleLanguage: '<script>',
        },
      }),
    );
    expect(parsed.status).toBe('repaired');
    expect(parsed.settings.language).toBe('de');
    expect(parsed.settings.themeMusic).toBe(false);
    expect(parsed.settings.maxBitrate).toBeNull();
    expect(parsed.settings.stillWatching).toBe(3);
    expect(parsed.settings.subtitleStyle).toEqual({
      size: 'large',
      color: 'white',
      background: 'shadow',
      position: 'low',
    });
    expect(parsed.settings.advanced.codecs.dts).toBe('on');
    expect(parsed.settings.advanced.codecs.av1).toBe('auto');
    expect(parsed.settings.advanced.dolbyVisionMkv).toBe('remux');
    expect(parsed.settings.audioLanguage).toBe('deu');
    expect(parsed.settings.subtitleLanguage).toBeNull();
  });

  it('migrates v1 data: the DTS switch becomes a codec override, the rest is kept', () => {
    const v1 = {
      language: 'de',
      subtitleMode: 'on',
      subtitleStyle: { size: 'large', background: 'box' },
      maxBitrate: 40_000_000,
      advanced: {
        dts: true,
        passthrough: false,
        dolbyVisionMkv: 'hdr10Fallback',
        statsOverlay: true,
      },
    };
    const parsed = parseSettings(JSON.stringify({ version: 1, settings: v1 }));
    expect(parsed.status).toBe('migrated');
    expect(parsed.settings).toEqual({
      ...DEFAULT_SETTINGS,
      language: 'de',
      subtitleMode: 'on',
      subtitleStyle: { size: 'large', color: 'white', background: 'box', position: 'low' },
      maxBitrate: 40_000_000,
      advanced: {
        ...DEFAULT_SETTINGS.advanced,
        codecs: { ...DEFAULT_SETTINGS.advanced.codecs, dts: 'on' },
        passthrough: false,
        dolbyVisionMkv: 'hdr10Fallback',
        statsOverlay: true,
      },
    });
    // DTS off in v1 = automatic (webOS reports no DTS by default).
    const off = parseSettings(
      JSON.stringify({ version: 1, settings: { advanced: { dts: false } } }),
    );
    expect(off.settings.advanced.codecs.dts).toBe('auto');
    // No version field = v1; no advanced section at all is fine too.
    expect(
      parseSettings(JSON.stringify({ settings: { themeMusic: true } })).settings.themeMusic,
    ).toBe(true);
  });

  it('derives the capability overrides and detects changes that need a restart', () => {
    const custom = {
      ...DEFAULT_SETTINGS,
      advanced: {
        ...DEFAULT_SETTINGS.advanced,
        codecs: { ...DEFAULT_SETTINGS.advanced.codecs, dts: 'on' as const, hevc: 'off' as const },
      },
    };
    const caps = capabilityOverridesFrom(custom);
    expect(caps).toEqual({ dts: true, passthrough: true, codecs: { dts: true, hevc: false } });
    const defaults = capabilityOverridesFrom(DEFAULT_SETTINGS);
    expect(defaults).toEqual({ dts: false, passthrough: true, codecs: {} });
    expect(capabilitiesDiffer(defaults, caps)).toBe(true);
    expect(capabilitiesDiffer(caps, capabilityOverridesFrom(custom))).toBe(false);
  });

  it('migrates older versions step by step', () => {
    // Hypothetical v1 → v2 → v3 history, injected for the test.
    const migrations: Record<number, SettingsMigration> = {
      1: (d) => ({ ...d, reduceMotion: d.reducedMotion === true ? 'on' : 'system' }),
      2: (d) => ({ ...d, language: d.lang }),
    };
    const parsed = parseSettings(
      JSON.stringify({ version: 1, settings: { reducedMotion: true, lang: 'de' } }),
      { version: 3, migrations },
    );
    expect(parsed.status).toBe('migrated');
    expect(parsed.settings.reduceMotion).toBe('on');
    expect(parsed.settings.language).toBe('de');
  });

  it('falls back to defaults when a migration is missing or throws', () => {
    const raw = JSON.stringify({ version: 1, settings: { language: 'de' } });
    expect(parseSettings(raw, { version: 2, migrations: {} }).status).toBe('repaired');
    const failing = parseSettings(raw, {
      version: 2,
      migrations: {
        1: () => {
          throw new Error('boom');
        },
      },
    });
    expect(failing).toEqual({ settings: DEFAULT_SETTINGS, status: 'repaired' });
  });

  it('reads data of a newer app version without overwriting it', () => {
    const storage = memoryStorage(stored({ language: 'de', futureField: 1 }, 99));
    const store = createSettingsStore(storage);
    expect(store.status).toBe('newerVersion');
    expect(store.settings.language).toBe('de');
    store.set('themeMusic', true);
    expect(store.settings.themeMusic).toBe(true);
    expect(storage.writes).toBe(0);
    expect(store.persisted()).toBe(false);
  });
});

describe('settings store', () => {
  it('persists every change immediately (versioned)', () => {
    const storage = memoryStorage();
    const store = createSettingsStore(storage);
    store.set('autoplayNextEpisode', false);
    store.update({ advanced: { codecs: { dts: 'on' } }, subtitleStyle: { size: 'large' } });
    const raw = JSON.parse(storage.data.get(SETTINGS_STORAGE_KEY) ?? '{}') as {
      version: number;
      settings: typeof DEFAULT_SETTINGS;
    };
    expect(raw.version).toBe(2);
    expect(raw.settings.autoplayNextEpisode).toBe(false);
    expect(raw.settings.advanced.codecs.dts).toBe('on');
    expect(raw.settings.advanced.codecs.truehd).toBe('auto');
    expect(raw.settings.advanced.passthrough).toBe(true);
    expect(raw.settings.subtitleStyle).toEqual({
      size: 'large',
      color: 'white',
      background: 'shadow',
      position: 'low',
    });
    expect(createSettingsStore(storage).snapshot()).toEqual(store.snapshot());
    expect(peekSettings(storage).advanced.codecs.dts).toBe('on');
  });

  it('ignores invalid values and unchanged writes', () => {
    const storage = memoryStorage();
    const store = createSettingsStore(storage);
    store.set('maxBitrate', 20_000_000);
    const writes = storage.writes;
    store.set('maxBitrate', Number.NaN);
    store.update({ subtitleMode: 'sometimes' as 'on' });
    store.set('maxBitrate', 20_000_000);
    expect(store.settings.maxBitrate).toBe(20_000_000);
    expect(store.settings.subtitleMode).toBe('forcedOnly');
    expect(storage.writes).toBe(writes);
  });

  it('is fine-grained reactive', () => {
    createRoot((dispose) => {
      const store = createSettingsStore(memoryStorage());
      const seen: boolean[] = [];
      createComputed(() => seen.push(store.settings.advanced.statsOverlay));
      store.set('themeMusic', true); // other field: no re-run
      store.update({ advanced: { statsOverlay: true } });
      expect(seen).toEqual([false, true]);
      dispose();
    });
  });

  it('keeps working when the storage throws', () => {
    const storage: KeyValueStorage = {
      get: () => {
        throw new Error('blocked');
      },
      set: () => {
        throw new Error('full');
      },
      remove: () => undefined,
    };
    const store = createSettingsStore(storage);
    expect(store.settings).toEqual(DEFAULT_SETTINGS);
    store.set('language', 'de');
    expect(store.settings.language).toBe('de');
    expect(store.persisted()).toBe(false);
    expect(peekSettings(storage)).toEqual(DEFAULT_SETTINGS);
  });

  it('resets to the defaults', () => {
    const store = createSettingsStore(memoryStorage(stored({ language: 'de', themeMusic: true })));
    store.reset();
    expect(store.snapshot()).toEqual(DEFAULT_SETTINGS);
  });
});

describe('reduce motion', () => {
  let dispose: (() => void) | undefined;
  afterEach(() => {
    dispose?.();
    dispose = undefined;
  });

  it('switches live with the setting', () => {
    const store = createSettingsStore(memoryStorage(stored({ reduceMotion: 'on' })));
    const host = document.createElement('div');
    dispose = render(() => <SettingsProvider store={store} />, host);
    const root = document.documentElement;
    expect(isReducedMotion()).toBe(true);
    expect(root.getAttribute(REDUCED_MOTION_ATTRIBUTE)).toBe('reduced');
    store.set('reduceMotion', 'off');
    expect(isReducedMotion()).toBe(false);
    expect(root.hasAttribute(REDUCED_MOTION_ATTRIBUTE)).toBe(false);
    store.set('reduceMotion', 'on');
    expect(isReducedMotion()).toBe(true);
  });
});

describe('navigation sound settings', () => {
  it('are on at medium volume by default', () => {
    expect(DEFAULT_SETTINGS.uiSounds).toBe(true);
    expect(DEFAULT_SETTINGS.uiSoundVolume).toBe('medium');
  });

  it('keep valid values and repair invalid ones', () => {
    const valid = parseSettings(
      JSON.stringify({ version: 2, settings: { uiSounds: false, uiSoundVolume: 'high' } }),
    );
    expect(valid.status).toBe('ok');
    expect(valid.settings.uiSounds).toBe(false);
    expect(valid.settings.uiSoundVolume).toBe('high');
    const invalid = parseSettings(
      JSON.stringify({ version: 2, settings: { uiSounds: 'yes', uiSoundVolume: 'loud' } }),
    );
    expect(invalid.status).toBe('repaired');
    expect(invalid.settings.uiSounds).toBe(true);
    expect(invalid.settings.uiSoundVolume).toBe('medium');
    const store = createSettingsStore(memoryStorage());
    store.set('uiSoundVolume', 'low');
    store.update({ uiSoundVolume: 'max' as never });
    expect(store.settings.uiSoundVolume).toBe('low');
  });
});
