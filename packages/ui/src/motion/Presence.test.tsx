import { createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred, flushPromises, type Deferred } from '../test-utils';
import { Presence } from './Presence';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('Presence', () => {
  it('keeps the child mounted until the exit animation has finished', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const [open, setOpen] = createSignal(true);
    let exit: Deferred<void> | undefined;
    const onExited = vi.fn();
    const dispose = render(
      () => (
        <Presence
          when={open()}
          onExit={() => {
            exit = deferred();
            return exit.promise;
          }}
          onExited={onExited}
        >
          <div class="panel">Panel</div>
        </Presence>
      ),
      host,
    );
    expect(host.querySelector('.panel')).not.toBeNull();

    setOpen(false);
    await flushPromises();
    expect(exit).toBeDefined();
    expect(host.querySelector('.panel')).not.toBeNull(); // still exiting

    exit?.resolve();
    await flushPromises();
    expect(host.querySelector('.panel')).toBeNull();
    expect(onExited).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('re-entering during the exit keeps the same element', async () => {
    const host = document.createElement('div');
    const [open, setOpen] = createSignal(true);
    let exit: Deferred<void> | undefined;
    const onEnter = vi.fn(() => Promise.resolve());
    const dispose = render(
      () => (
        <Presence
          when={open()}
          appear={false}
          onEnter={onEnter}
          onExit={() => {
            exit = deferred();
            return exit.promise;
          }}
        >
          <div class="panel" />
        </Presence>
      ),
      host,
    );
    const first = host.querySelector('.panel');
    expect(onEnter).not.toHaveBeenCalled(); // appear=false

    setOpen(false);
    await flushPromises();
    setOpen(true);
    await flushPromises();
    exit?.resolve(); // the stale exit must not unmount
    await flushPromises();
    expect(host.querySelector('.panel')).toBe(first);
    expect(onEnter).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('mounts and enters when shown later', async () => {
    const host = document.createElement('div');
    const [open, setOpen] = createSignal(false);
    const onEnter = vi.fn(() => Promise.resolve());
    const dispose = render(
      () => (
        <Presence when={open()} onEnter={onEnter}>
          <div class="panel" />
        </Presence>
      ),
      host,
    );
    expect(host.querySelector('.panel')).toBeNull();
    setOpen(true);
    await flushPromises();
    expect(host.querySelector('.panel')).not.toBeNull();
    expect(onEnter).toHaveBeenCalledTimes(1);

    // Without element.animate (jsdom) the default exit completes at once.
    setOpen(false);
    await flushPromises();
    expect(host.querySelector('.panel')).toBeNull();
    dispose();
  });
});
