import type { KeyValueStorage } from '@cleanfin/core';
import { createSignal, type Accessor } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import {
  applyPatch,
  DEFAULT_SETTINGS,
  parseSettings,
  serializeSettings,
  SETTINGS_STORAGE_KEY,
  SETTINGS_VERSION,
  type ParseOptions,
  type Settings,
  type SettingsPatch,
  type SettingsStatus,
} from './model';

/** Reactive, persisted settings. Read `store.settings.x` inside JSX/effects. */
export interface SettingsStore {
  /** Solid store (read-only): fine-grained, `settings.advanced.statsOverlay` tracks only that field. */
  readonly settings: Settings;
  /** How the stored data was found at startup. */
  readonly status: SettingsStatus;
  /** Whether the last write reached the storage (false after a storage error / newer version). */
  readonly persisted: Accessor<boolean>;
  /** Counts changes that could not be stored (storage error, read-only newer data). */
  readonly saveFailures: Accessor<number>;
  /** Sets one top-level field. Invalid values are ignored. */
  set<K extends keyof Settings>(key: K, value: Settings[K]): void;
  /** Deep-merges a patch (`{ advanced: { statsOverlay: true } }`). Invalid values are ignored. */
  update(patch: SettingsPatch): void;
  /** Back to the defaults. */
  reset(): void;
  /** Plain snapshot (non-reactive). */
  snapshot(): Settings;
}

export interface SettingsStoreOptions extends ParseOptions {
  readonly key?: string;
}

/**
 * Loads the settings synchronously from `storage` and persists every change
 * immediately. Works outside components (no owner needed).
 */
export function createSettingsStore(
  storage: KeyValueStorage,
  options: SettingsStoreOptions = {},
): SettingsStore {
  const key = options.key ?? SETTINGS_STORAGE_KEY;
  const version = options.version ?? SETTINGS_VERSION;
  let raw: string | null = null;
  let readFailed = false;
  try {
    raw = storage.get(key);
  } catch {
    readFailed = true;
  }
  const parsed = parseSettings(raw, options);
  const readOnly = parsed.status === 'newerVersion';
  let current = parsed.settings;
  const [settings, setSettings] = createStore<Settings>(cloneSettings(current));
  const [persisted, setPersisted] = createSignal(!readOnly && !readFailed);
  const [saveFailures, setSaveFailures] = createSignal(0);
  const failed = (): void => {
    setPersisted(false);
    setSaveFailures((n) => n + 1);
  };

  const commit = (next: Settings): void => {
    if (serializeSettings(next) === serializeSettings(current)) return;
    current = next;
    setSettings(reconcile(cloneSettings(next)));
    if (readOnly) {
      failed();
      return;
    }
    try {
      storage.set(key, serializeSettings(next, version));
      setPersisted(true);
    } catch {
      failed();
    }
  };

  return {
    settings,
    status: parsed.status,
    persisted,
    saveFailures,
    set: (field, value) => {
      commit(applyPatch(current, { [field]: value }));
    },
    update: (patch) => {
      commit(applyPatch(current, patch));
    },
    reset: () => {
      commit(DEFAULT_SETTINGS);
    },
    snapshot: () => current,
  };
}

/** Reads the settings once without creating a store (bootstrap, before the platform exists). */
export function peekSettings(
  storage: KeyValueStorage,
  options: SettingsStoreOptions = {},
): Settings {
  try {
    return parseSettings(storage.get(options.key ?? SETTINGS_STORAGE_KEY), options).settings;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function cloneSettings(s: Settings): Settings {
  return {
    ...s,
    subtitleStyle: { ...s.subtitleStyle },
    advanced: { ...s.advanced, codecs: { ...s.advanced.codecs } },
  };
}
