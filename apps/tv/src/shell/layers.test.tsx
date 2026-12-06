import { createFocusManager, FocusProvider } from '@cleanfin/focus';
import { render } from 'solid-js/web';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLayers, LayerHost, LayersProvider, useToast, type ToastApi } from './layers';

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

function mount(): { host: HTMLElement; toast: ToastApi } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const layers = createLayers();
  let toast: ToastApi | undefined;
  function Screen(): null {
    toast = useToast();
    return null;
  }
  dispose = render(
    () => (
      <FocusProvider manager={createFocusManager()}>
        <LayersProvider layers={layers}>
          <Screen />
          <LayerHost />
        </LayersProvider>
      </FocusProvider>
    ),
    host,
  );
  if (!toast) throw new Error('no toast');
  return { host, toast };
}

describe('app-wide toast', () => {
  it('shows a message from any component and hides it after its duration', () => {
    vi.useFakeTimers();
    const { host, toast } = mount();
    expect(host.querySelector('.cf-toast')).toBeNull();
    toast.show('Added to My List', { duration: 1000 });
    expect(host.querySelector('.cf-toast')?.textContent).toContain('Added to My List');
    expect(host.querySelector('.cf-toast')?.closest('.cf-layer--toast')).not.toBeNull();
    // A new message replaces the old one and restarts the timer.
    vi.advanceTimersByTime(800);
    toast.show('Removed from My List', { duration: 1000 });
    vi.advanceTimersByTime(800);
    expect(toast.current()?.text).toBe('Removed from My List');
    expect(host.querySelectorAll('.cf-toast')).toHaveLength(1);
    vi.advanceTimersByTime(300);
    expect(toast.current()).toBeNull();
  });

  it('never takes focus', () => {
    const { host, toast } = mount();
    toast.show('Hint');
    expect(host.querySelector('.cf-toast [data-focused]')).toBeNull();
    expect(host.querySelector('.cf-layer--toast')?.hasAttribute('data-focus-scope')).toBe(false);
    toast.hide();
    expect(toast.current()).toBeNull();
  });
});
