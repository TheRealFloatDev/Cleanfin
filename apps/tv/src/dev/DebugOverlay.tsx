import { getElement, useFocusedNode, useInputMode } from '@cleanfin/focus';
import { createSignal, For, onCleanup, Show, type JSX } from 'solid-js';
import { useRouter } from '../router';

/** Toggle: Ctrl+Shift+D or F9 (browser / dev server only). */
export function isDebugToggle(e: KeyboardEvent): boolean {
  return e.key === 'F9' || (e.ctrlKey && e.shiftKey && (e.key === 'D' || e.key === 'd'));
}

/**
 * Development overlay: FPS, input mode, focused node, router stack. Only
 * rendered behind `import.meta.env.DEV`, so production builds drop it (and
 * it uses inline styles: no CSS ends up in the bundle either).
 */
export function DebugOverlay(): JSX.Element {
  const [open, setOpen] = createSignal(false);
  const onKey = (e: KeyboardEvent): void => {
    if (!isDebugToggle(e)) return;
    e.preventDefault();
    setOpen((v) => !v);
  };
  window.addEventListener('keydown', onKey);
  onCleanup(() => {
    window.removeEventListener('keydown', onKey);
  });
  return (
    <Show when={open()}>
      <Panel />
    </Show>
  );
}

function Panel(): JSX.Element {
  const router = useRouter();
  const mode = useInputMode();
  const focused = useFocusedNode();
  const [fps, setFps] = createSignal(0);

  let frames = 0;
  let last = performance.now();
  let raf = requestAnimationFrame(function tick(now) {
    frames++;
    if (now - last >= 500) {
      setFps(Math.round((frames * 1000) / (now - last)));
      frames = 0;
      last = now;
    }
    raf = requestAnimationFrame(tick);
  });
  onCleanup(() => {
    cancelAnimationFrame(raf);
  });

  const describe = (): string => {
    const node = focused();
    if (!node) return '–';
    const el = getElement(node);
    const label = el?.getAttribute('data-testid') ?? el?.textContent.trim().slice(0, 32) ?? '';
    return `${node.id ?? '#'} ${el ? el.tagName.toLowerCase() : '?'} ${label}`;
  };

  return (
    <div style={PANEL} data-testid="debug-overlay">
      <div>
        <b>{fps()}</b> fps · input <b>{mode()}</b>
        <Show when={router.transitioning()}>{(kind) => <> · {kind()}…</>}</Show>
      </div>
      <div>focus: {describe()}</div>
      <div>stack:</div>
      <For each={router.stack()}>
        {(entry, i) => (
          <div style={{ 'padding-left': '12px' }}>
            {i()}. {entry.screen} #{entry.id} · {entry.phase()} · {entry.presence()}
          </div>
        )}
      </For>
    </div>
  );
}

const PANEL: JSX.CSSProperties = {
  position: 'absolute',
  top: '16px',
  right: '16px',
  'z-index': '1000',
  'min-width': '420px',
  padding: '12px 16px',
  'border-radius': '8px',
  background: 'rgba(0, 0, 0, 0.82)',
  color: '#9f9',
  font: '20px/1.4 monospace',
  'pointer-events': 'none',
  'white-space': 'pre',
};
