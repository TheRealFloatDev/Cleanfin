import { FocusScope, useFocusManager } from '@cleanfin/focus';
import { timing, Toast, type IconComponent, type ToastMessage } from '@cleanfin/ui';
import {
  createContext,
  createSignal,
  For,
  onCleanup,
  Show,
  useContext,
  type Accessor,
  type JSX,
} from 'solid-js';

/**
 * - `sheet` / `modal`: focus-trapping layer (z 200 / 300). Back closes it
 *   unless `onBack` says otherwise.
 * - `toast`: non-interactive, never takes focus (z 500).
 */
export type LayerKind = 'sheet' | 'modal' | 'toast';

export interface LayerOptions {
  /** Default `modal`. */
  readonly kind?: LayerKind;
  /**
   * Back inside the layer. Default: close the layer. Return `true` if you
   * handled it yourself (e.g. a sheet with an inner page).
   */
  readonly onBack?: (close: () => void) => boolean;
  /** Called after the layer was removed. */
  readonly onClose?: () => void;
}

export interface LayerHandle {
  readonly id: number;
  close(): void;
}

export interface LayerEntry {
  readonly id: number;
  readonly kind: LayerKind;
  readonly render: (close: () => void) => JSX.Element;
  readonly options: LayerOptions;
  readonly close: () => void;
}

export interface LayersApi {
  /**
   * Opens a layer above all screens. `render` gets `close`. Layers are
   * rendered in opening order (the latest on top within its kind).
   */
  open(render: (close: () => void) => JSX.Element, options?: LayerOptions): LayerHandle;
  close(id: number): void;
  closeAll(): void;
  readonly layers: Accessor<readonly LayerEntry[]>;
  /** The app-wide toast (one at a time, never takes focus). See `useToast()`. */
  readonly toast: ToastApi;
}

export interface ToastOptions {
  readonly icon?: IconComponent;
  /** ms on screen. Default `timing.toast`. */
  readonly duration?: number;
}

export interface ToastApi {
  /** Shows a short hint at the bottom; replaces the current one and restarts its timer. */
  show(text: string, options?: ToastOptions): void;
  hide(): void;
  readonly current: Accessor<ToastMessage | null>;
}

function createToastState(): ToastApi {
  const [current, setCurrent] = createSignal<ToastMessage | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hide = (): void => {
    clearTimeout(timer);
    timer = undefined;
    setCurrent(null);
  };
  return {
    show: (text, options = {}) => {
      clearTimeout(timer);
      setCurrent({ text, icon: options.icon });
      timer = setTimeout(hide, options.duration ?? timing.toast);
    },
    hide,
    current,
  };
}

const LayersContext = createContext<LayersApi>();

export function createLayers(): LayersApi {
  let nextId = 1;
  const [layers, setLayers] = createSignal<readonly LayerEntry[]>([]);
  const toast = createToastState();
  const close = (id: number): void => {
    const entry = layers().find((l) => l.id === id);
    if (!entry) return;
    setLayers((list) => list.filter((l) => l.id !== id));
    entry.options.onClose?.();
  };
  return {
    open: (render, options = {}) => {
      const id = nextId++;
      const entry: LayerEntry = {
        id,
        kind: options.kind ?? 'modal',
        render,
        options,
        close: () => {
          close(id);
        },
      };
      setLayers((list) => [...list, entry]);
      return { id, close: entry.close };
    },
    close,
    closeAll: () => {
      for (const entry of layers()) close(entry.id);
    },
    layers,
    toast,
  };
}

export function LayersProvider(props: { layers: LayersApi; children?: JSX.Element }): JSX.Element {
  return (
    // eslint-disable-next-line solid/reactivity -- the api object never changes
    <LayersContext.Provider value={props.layers}>{props.children}</LayersContext.Provider>
  );
}

/** Global dialogs/sheets/toasts: `useLayers().open((close) => <MyDialog onDone={close} />)`. */
export function useLayers(): LayersApi {
  const layers = useContext(LayersContext);
  if (!layers) throw new Error('useLayers: missing <LayersProvider>');
  return layers;
}

/**
 * The app-wide toast: `useToast().show(t('detail.addedToList'), { icon: IconCheck })`.
 * Works from any screen; rendered by `<LayerHost>` above screens and layers.
 */
export function useToast(): ToastApi {
  return useLayers().toast;
}

const Z: Record<LayerKind, string> = {
  sheet: 'var(--cf-z-sheet)',
  modal: 'var(--cf-z-modal)',
  toast: 'var(--cf-z-toast)',
};

/**
 * Renders the open layers. Interactive layers are modal focus scopes attached
 * to the focus root (not to the screen below), so a router change underneath
 * never disables their trap.
 */
export function LayerHost(): JSX.Element {
  const layers = useLayers();
  const manager = useFocusManager();
  onCleanup(() => {
    layers.toast.hide();
  });
  return (
    <>
      <For each={layers.layers()}>
        {(layer) => (
          <Show
            when={layer.kind !== 'toast'}
            fallback={
              <div class="cf-layer cf-layer--toast" style={{ 'z-index': Z.toast }}>
                {layer.render(layer.close)}
              </div>
            }
          >
            <FocusScope
              parent={manager.root}
              class={`cf-layer cf-layer--${layer.kind}`}
              style={{ 'z-index': Z[layer.kind] }}
              data-layer-id={String(layer.id)}
              onBack={() => {
                const custom = layer.options.onBack;
                if (custom) return custom(layer.close);
                layer.close();
                return true;
              }}
            >
              {layer.render(layer.close)}
            </FocusScope>
          </Show>
        )}
      </For>
      <div class="cf-layer cf-layer--toast" style={{ 'z-index': Z.toast }}>
        <Toast message={layers.toast.current()} />
      </div>
    </>
  );
}
