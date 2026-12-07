import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createThemeMusic, type ThemeAudio, type ThemeMusicService } from './service';

class FakeAudio implements ThemeAudio {
  src = '';
  volume = 1;
  playing = false;
  plays = 0;
  refuse = false;
  readonly listeners = new Map<string, () => void>();
  play(): Promise<void> {
    this.plays++;
    if (this.refuse) return Promise.reject(new Error('NotAllowedError'));
    this.playing = true;
    return Promise.resolve();
  }
  pause(): void {
    this.playing = false;
  }
  removeAttribute(name: string): void {
    if (name === 'src') this.src = '';
  }
  load(): void {
    // nothing
  }
  addEventListener(type: 'ended' | 'error', listener: () => void): void {
    this.listeners.set(type, listener);
  }
}

let audio: FakeAudio;
let created: number;
let music: ThemeMusicService;

const song = (url: string | undefined = 'http://srv/Audio/s1/universal') => ({
  load: vi.fn(() => Promise.resolve(url)),
});

beforeEach(() => {
  vi.useFakeTimers();
  audio = new FakeAudio();
  created = 0;
  music = createThemeMusic({
    createAudio: () => {
      created++;
      return audio;
    },
    clock: {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => {
        clearTimeout(h as ReturnType<typeof setTimeout>);
      },
      now: () => Date.now(),
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('theme music', () => {
  it('waits for the page to rest 1.5 s, then fades in to a quiet volume', async () => {
    const request = song();
    music.play(request);
    expect(music.state()).toBe('waiting');
    await vi.advanceTimersByTimeAsync(1400);
    expect(request.load).not.toHaveBeenCalled();
    expect(audio.plays).toBe(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(request.load).toHaveBeenCalledTimes(1);
    expect(music.state()).toBe('playing');
    expect(audio.src).toBe('http://srv/Audio/s1/universal');
    expect(audio.volume).toBe(0);
    await vi.advanceTimersByTimeAsync(400);
    expect(audio.volume).toBeGreaterThan(0.1);
    expect(audio.volume).toBeLessThan(0.15);
    await vi.advanceTimersByTimeAsync(500);
    expect(audio.volume).toBe(0.25);
  });

  it('fades out in about half a second and stops when the page is left', async () => {
    const ticket = music.play(song());
    await vi.advanceTimersByTimeAsync(2500);
    music.stop(ticket);
    expect(music.state()).toBe('fadingOut');
    await vi.advanceTimersByTimeAsync(250);
    expect(audio.volume).toBeGreaterThan(0.1);
    expect(audio.playing).toBe(true);
    await vi.advanceTimersByTimeAsync(300);
    expect(music.state()).toBe('idle');
    expect(audio.playing).toBe(false);
    expect(audio.src).toBe('');
  });

  it('reports the start only once the song really starts', async () => {
    const onStart = vi.fn();
    const ticket = music.play({ ...song(), onStart });
    await vi.advanceTimersByTimeAsync(1000);
    expect(onStart).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(600);
    expect(onStart).toHaveBeenCalledTimes(1);
    music.stop(ticket);
    const early = vi.fn();
    music.stop(music.play({ ...song(), onStart: early }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(early).not.toHaveBeenCalled();
  });

  it('never starts when the page is left before it came to rest', async () => {
    const request = song();
    const ticket = music.play(request);
    await vi.advanceTimersByTimeAsync(1000);
    music.stop(ticket);
    await vi.advanceTimersByTimeAsync(5000);
    expect(request.load).not.toHaveBeenCalled();
    expect(created).toBe(0);
    expect(music.state()).toBe('idle');
  });

  it('drops a song that arrives after the page was left', async () => {
    let resolve: (url: string) => void = () => undefined;
    const ticket = music.play({
      load: () =>
        new Promise<string>((r) => {
          resolve = r;
        }),
    });
    await vi.advanceTimersByTimeAsync(1500);
    music.stop(ticket);
    resolve('http://srv/late');
    await vi.advanceTimersByTimeAsync(2000);
    expect(audio.plays).toBe(0);
    expect(music.state()).toBe('idle');
  });

  it('plays one song at a time: a new page cuts the previous one', async () => {
    const first = music.play(song('http://srv/a'));
    await vi.advanceTimersByTimeAsync(2500);
    expect(audio.src).toBe('http://srv/a');
    music.play(song('http://srv/b'));
    expect(audio.playing).toBe(false); // cut at once, no overlap
    music.stop(first); // stale ticket: ignored
    expect(music.state()).toBe('waiting');
    await vi.advanceTimersByTimeAsync(1600);
    expect(audio.src).toBe('http://srv/b');
    expect(audio.playing).toBe(true);
    expect(created).toBe(1);
  });

  it('cuts at once for video playback and when the app is hidden', async () => {
    const ticket = music.play(song());
    await vi.advanceTimersByTimeAsync(2500);
    music.stop(ticket, { immediate: true });
    expect(audio.playing).toBe(false);
    expect(music.state()).toBe('idle');

    music.play(song());
    await vi.advanceTimersByTimeAsync(2500);
    music.stopAll();
    expect(audio.playing).toBe(false);
    expect(music.state()).toBe('idle');
  });

  it('fails silently: no song, lookup error, autoplay refused, media error', async () => {
    music.play({ load: () => Promise.resolve(undefined) });
    await vi.advanceTimersByTimeAsync(1600);
    expect(music.state()).toBe('idle');

    music.play({ load: () => Promise.reject(new Error('offline')) });
    await vi.advanceTimersByTimeAsync(1600);
    expect(music.state()).toBe('idle');

    music.play({
      load: () => {
        throw new Error('sync');
      },
    });
    await vi.advanceTimersByTimeAsync(1600);
    expect(music.state()).toBe('idle');

    audio.refuse = true;
    music.play(song());
    await vi.advanceTimersByTimeAsync(1600);
    expect(music.state()).toBe('idle');

    audio.refuse = false;
    music.play(song());
    await vi.advanceTimersByTimeAsync(1600);
    expect(music.state()).toBe('playing');
    audio.listeners.get('error')?.();
    expect(music.state()).toBe('idle');
    expect(audio.playing).toBe(false);
  });

  it('returns to idle when the song ends (no loop)', async () => {
    music.play(song());
    await vi.advanceTimersByTimeAsync(2500);
    audio.listeners.get('ended')?.();
    expect(music.state()).toBe('idle');
  });
});
