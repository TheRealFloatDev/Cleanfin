import { initReducedMotion } from '@cleanfin/ui';
import { createContext, createEffect, onCleanup, useContext, type JSX } from 'solid-js';
import { reducedMotionPreference } from './model';
import type { SettingsStore } from './store';

const SettingsContext = createContext<SettingsStore>();

/**
 * Provides the settings store and keeps global side effects in sync:
 * "Reduce motion" is applied live (`<html data-cf-motion>` + the ui signal).
 */
export function SettingsProvider(props: {
  store: SettingsStore;
  children?: JSX.Element;
}): JSX.Element {
  // eslint-disable-next-line solid/reactivity -- the store object never changes
  const store = props.store;
  createEffect(() => {
    const dispose = initReducedMotion(reducedMotionPreference(store.settings.reduceMotion));
    onCleanup(dispose);
  });
  return <SettingsContext.Provider value={store}>{props.children}</SettingsContext.Provider>;
}

/**
 * `const settings = useSettings();`
 * read: `settings.settings.autoplayNextEpisode` (reactive),
 * write: `settings.set('themeMusic', true)` / `settings.update({ advanced: { codecs: { dts: 'on' } } })`.
 */
export function useSettings(): SettingsStore {
  const store = useContext(SettingsContext);
  if (!store) throw new Error('useSettings: missing <SettingsProvider>');
  return store;
}
