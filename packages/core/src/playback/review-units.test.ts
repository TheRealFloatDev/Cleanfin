// Unit-level regression tests from the player review (see src/player/review.test.ts).
import { describe, expect, it } from 'vitest';
import type { MediaStream } from '../library/types';
import { WEBOS_CAPS } from '../testing/player-fakes';
import { selectAudioStream, selectDefaultTracks } from './tracks';
import { createCueIndex, parseCueText, parseWebVtt, type SubtitleCue } from './webvtt';
import { trickplayFrame, trickplayPreloadUrls, type TrickplayInfo } from './trickplay';

const cue = (start: number, end: number, text = 'x'): SubtitleCue => ({
  startSeconds: start,
  endSeconds: end,
  text,
  spans: [{ text, italic: false, bold: false, underline: false }],
  position: 'bottom',
});

/** A cue whose time fields count their reads (operation counter for `activeAt`). */
function countingCue(start: number, end: number, counter: { reads: number }): SubtitleCue {
  const base = cue(start, end);
  return Object.defineProperties(
    { ...base },
    {
      startSeconds: {
        get: () => {
          counter.reads++;
          return start;
        },
      },
      endSeconds: {
        get: () => {
          counter.reads++;
          return end;
        },
      },
    },
  );
}

describe('WebVTT', () => {
  it('a very long cue does not make activeAt O(n) (operation count)', () => {
    const lookups = (withLong: boolean): { reads: number; hits: number } => {
      const counter = { reads: 0 };
      const cues: SubtitleCue[] = withLong ? [countingCue(0, 7200, counter)] : [];
      for (let i = 0; i < 20_000; i++) {
        cues.push(countingCue(1 + i * 0.36, 1 + i * 0.36 + 0.3, counter));
      }
      const index = createCueIndex(cues);
      counter.reads = 0; // only count the lookups
      let hits = 0;
      for (let t = 0; t < 7200; t += 0.25) hits += index.activeAt(t).length;
      return { reads: counter.reads, hits };
    };
    const plain = lookups(false);
    const long = lookups(true);
    // 28 800 lookups. Before the fix each lookup after the long cue walked
    // back to index 0 (~ 3·10⁸ reads); now a long cue adds a constant.
    expect(long.hits).toBe(plain.hits + 28_800);
    expect(long.reads).toBeLessThan(plain.reads + 28_800 * 4);
    expect(long.reads).toBeLessThan(28_800 * 40);
  });

  it('long and short cues come back in start order', () => {
    const index = createCueIndex([cue(10, 12, 'b'), cue(0, 3600, 'sign'), cue(9, 11, 'a')]);
    expect(index.activeAt(10.5).map((c) => c.text)).toEqual(['sign', 'a', 'b']);
    expect(index.activeAt(100).map((c) => c.text)).toEqual(['sign']);
    expect(index.activeAt(4000)).toBe(index.activeAt(5000)); // same empty instance
  });

  it('OK: same start time, overlaps, multi-line, entities, tags', () => {
    const vtt = [
      'WEBVTT',
      '',
      '00:00:01.000 --> 00:00:03.000 line:0',
      '<i>Top</i> &amp; &lt;b&gt;',
      '',
      '00:00:01.000 --> 00:00:02.000',
      'Line 1',
      '<b>Line 2</b>',
      '',
      '00:00:0x.000 --> 00:00:02.000',
      'broken',
      '',
      '00:00:05,500 --> 00:00:04.000',
      'reversed',
    ].join('\n');
    const r = parseWebVtt(vtt);
    expect(r.skipped).toBe(2);
    expect(r.cues.map((c) => c.text)).toEqual(['Line 1\nLine 2', 'Top & <b>']);
    expect(r.cues[1]?.position).toBe('top');
    expect(createCueIndex(r.cues).activeAt(1.5).length).toBe(2);
  });

  it('a literal "<" is text, real tags (incl. classes, voice, timestamps) are tags', () => {
    const spans = parseCueText('5 < 6 and 7 > 3');
    expect(spans.map((s) => s.text).join('')).toBe('5 < 6 and 7 > 3');
    const tagged = parseCueText(
      '<v Bob>Hi</v> <c.yellow.bg>there</c><00:01.500> <i>x</i> <font color="red">y</font> a<b',
    );
    expect(tagged.map((s) => s.text).join('')).toBe('Hi there x y a<b');
    expect(tagged.find((s) => s.text === 'x')?.italic).toBe(true);
  });
});

describe('trickplay', () => {
  const base: TrickplayInfo = {
    width: 320,
    height: 180,
    tileWidth: 10,
    tileHeight: 10,
    thumbnailCount: 140,
    intervalSeconds: 10,
    bandwidth: 0,
    itemId: 'i',
    mediaSourceId: 'i',
    thumbnailsPerTile: 100,
    tileCount: 2,
    urlPrefix: 'p/',
    urlSuffix: '.jpg',
  };

  it('OK: last frame / beyond the end clamp to the last thumbnail', () => {
    expect(trickplayFrame(base, 99999)).toMatchObject({
      tileIndex: 1,
      thumbnailIndex: 139,
      x: 9 * 320,
      y: 3 * 180,
      // The last sprite is padded to the full 10×10 grid by Jellyfin.
      spriteHeight: 10 * 180,
    });
    expect(trickplayFrame(base, -5).thumbnailIndex).toBe(0);
    expect(trickplayPreloadUrls(base, 99999)).toEqual(['p/1.jpg', 'p/0.jpg']);
  });

  it('DOC: ThumbnailCount 0 would give tile -1, but toTrickplay() drops such manifests (unreachable)', () => {
    const empty = { ...base, thumbnailCount: 0, tileCount: 0 };
    const frame = trickplayFrame(empty, 0);
    expect(frame.tileIndex).toBe(-1);
  });
});

describe('default tracks (realistic German remux)', () => {
  const s = (
    index: number,
    type: 'audio' | 'subtitle',
    extra: Partial<MediaStream> = {},
  ): MediaStream => ({
    index,
    type,
    isDefault: false,
    isForced: false,
    isExternal: false,
    ...extra,
  });

  it('OK: German preferred, English default flag, commentary skipped', () => {
    const source = {
      defaultAudioStreamIndex: undefined,
      defaultSubtitleStreamIndex: undefined,
      streams: [
        s(1, 'audio', { language: 'eng', codec: 'truehd', isDefault: true }),
        s(2, 'audio', { language: 'ger', codec: 'commentary', title: 'Kommentar' }),
        s(3, 'audio', { language: 'ger', codec: 'eac3' }),
        s(4, 'subtitle', {
          language: 'ger',
          isForced: true,
          codec: 'subrip',
          isTextSubtitle: true,
        }),
        s(5, 'subtitle', { language: 'ger', codec: 'subrip', isTextSubtitle: true }),
        s(6, 'subtitle', { language: 'eng', codec: 'subrip', isTextSubtitle: true, title: 'SDH' }),
      ],
    };
    expect(
      selectDefaultTracks(source, {
        audioLanguage: 'de',
        subtitleLanguage: 'de',
        subtitleMode: 'foreignAudio',
      }),
    ).toEqual({ audioStreamIndex: 3, subtitleStreamIndex: 4 });
    // English-only audio → full German subs.
    expect(
      selectDefaultTracks(
        { ...source, streams: source.streams.filter((x) => x.index !== 2 && x.index !== 3) },
        { audioLanguage: 'de', subtitleLanguage: 'de', subtitleMode: 'foreignAudio' },
      ),
    ).toEqual({ audioStreamIndex: 1, subtitleStreamIndex: 5 });
  });

  it('with capabilities, same-language tracks are ranked by playability (AC3 before DTS on webOS)', () => {
    const source = {
      defaultAudioStreamIndex: 1,
      defaultSubtitleStreamIndex: undefined,
      streams: [
        s(1, 'audio', {
          language: 'ger',
          codec: 'dts',
          profile: 'DTS-HD MA',
          channels: 8,
          isDefault: true,
        }),
        s(2, 'audio', { language: 'ger', codec: 'ac3', channels: 6 }),
      ],
    };
    const prefs = { audioLanguage: 'de', subtitleMode: 'off' } as const;
    expect(selectDefaultTracks(source, prefs, { capabilities: WEBOS_CAPS }).audioStreamIndex).toBe(
      2,
    );
    // Without capabilities: unchanged (server default / file order).
    expect(selectDefaultTracks(source, prefs).audioStreamIndex).toBe(1);
    // A TV with DTS passthrough keeps the better track.
    const dtsCaps = {
      ...WEBOS_CAPS,
      audioPassthrough: [...WEBOS_CAPS.audioPassthrough, 'dts' as const],
    };
    expect(selectAudioStream(source, prefs, { capabilities: dtsCaps })?.index).toBe(1);
  });

  it('equally playable: Atmos / more channels win; commentary and audio description last', () => {
    const source = {
      defaultAudioStreamIndex: 1,
      defaultSubtitleStreamIndex: undefined,
      streams: [
        s(1, 'audio', { language: 'ger', codec: 'ac3', channels: 6, isDefault: true }),
        s(2, 'audio', { language: 'ger', codec: 'aac', channels: 2, title: 'Hörfilm' }),
        s(3, 'audio', { language: 'ger', codec: 'eac3', channels: 6, title: 'Atmos' }),
        s(4, 'audio', { language: 'ger', codec: 'eac3', channels: 8, title: 'Kommentar' }),
        s(5, 'audio', { language: 'eng', codec: 'truehd', channels: 8 }),
      ],
    };
    const options = { capabilities: WEBOS_CAPS };
    expect(selectAudioStream(source, { audioLanguage: 'de' }, options)?.index).toBe(3);
    // No language match: playability, then the server default (no quality ranking).
    expect(selectAudioStream(source, { audioLanguage: 'fr' }, options)?.index).toBe(1);
  });

  it('does not auto-select a subtitle that needs burn-in; prefers an equivalent text one', () => {
    const streams = [
      s(1, 'audio', { language: 'ger', codec: 'eac3' }),
      s(3, 'subtitle', { language: 'ger', codec: 'pgssub', isForced: true, isTextSubtitle: false }),
      s(4, 'subtitle', { language: 'ger', codec: 'pgssub', isTextSubtitle: false }),
    ];
    const source = {
      defaultAudioStreamIndex: undefined,
      defaultSubtitleStreamIndex: undefined,
      streams,
    };
    const prefs = {
      audioLanguage: 'de',
      subtitleLanguage: 'de',
      subtitleMode: 'forcedOnly',
    } as const;
    expect(selectDefaultTracks(source, prefs)).toEqual({
      audioStreamIndex: 1,
      subtitleStreamIndex: -1,
      skippedSubtitleStreamIndex: 3,
    });
    // An equivalent text subtitle (same language, also forced) is used instead.
    const withText = {
      ...source,
      streams: [
        ...streams,
        s(5, 'subtitle', { language: 'ger', codec: 'subrip', isTextSubtitle: true }),
        s(6, 'subtitle', {
          language: 'ger',
          codec: 'subrip',
          isForced: true,
          isTextSubtitle: true,
        }),
      ],
    };
    expect(selectDefaultTracks(withText, prefs)).toEqual({
      audioStreamIndex: 1,
      subtitleStreamIndex: 6,
    });
    // Opt-in: burn-in allowed.
    expect(
      selectDefaultTracks(source, { ...prefs, autoSelectBurnIn: true }).subtitleStreamIndex,
    ).toBe(3);
  });

  it('OK: und / missing tags fall back to the server default', () => {
    const source = {
      defaultAudioStreamIndex: 2,
      defaultSubtitleStreamIndex: undefined,
      streams: [s(1, 'audio', { language: 'und' }), s(2, 'audio', {})],
    };
    expect(
      selectDefaultTracks(source, { audioLanguage: 'de', subtitleMode: 'forcedOnly' }),
    ).toEqual({
      audioStreamIndex: 2,
      subtitleStreamIndex: -1,
    });
  });
});
