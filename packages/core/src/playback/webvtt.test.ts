import { describe, expect, it } from 'vitest';
import {
  createCueIndex,
  parseCueText,
  parseTimestamp,
  parseWebVtt,
  type SubtitleCue,
} from './webvtt';

const VTT = `WEBVTT
Kind: captions

NOTE a comment
spanning lines

STYLE
::cue { color: yellow }

1
00:00:01.000 --> 00:00:04.000
Hello <i>there</i>!

intro
00:00:03.500 --> 00:00:05.000 line:0 position:50%
<b>Top</b> &amp; <u>under</u>
second line

00:01:02.250 --> 00:01:03.000
<c.yellow>styled</c> <v Bob>voice</v> &lt;3&gt;
`;

describe('WebVTT parser', () => {
  it('parses cues with ids, settings, tags and entities', () => {
    const { cues, skipped } = parseWebVtt(VTT);
    expect(skipped).toBe(0);
    expect(cues).toHaveLength(3);
    expect(cues[0]).toMatchObject({
      id: '1',
      startSeconds: 1,
      endSeconds: 4,
      text: 'Hello there!',
      position: 'bottom',
    });
    expect(cues[0]?.spans).toEqual([
      { text: 'Hello ', italic: false, bold: false, underline: false },
      { text: 'there', italic: true, bold: false, underline: false },
      { text: '!', italic: false, bold: false, underline: false },
    ]);
    expect(cues[1]).toMatchObject({
      id: 'intro',
      text: 'Top & under\nsecond line',
      position: 'top',
    });
    expect(cues[1]?.spans.map((s) => [s.text, s.bold, s.underline])).toEqual([
      ['Top', true, false],
      [' & ', false, false],
      ['under', false, true],
      ['\nsecond line', false, false],
    ]);
    expect(cues[2]).toMatchObject({ startSeconds: 62.25, text: 'styled voice <3>' });
  });

  it('tolerates SRT input, CRLF, BOM, broken blocks and unclosed tags', () => {
    const srt =
      '﻿1\r\n00:00:01,500 --> 00:00:02,000\r\n<i>unclosed\r\n\r\n' +
      'garbage block\r\nwithout timing\r\n\r\n' +
      '3\r\n00:00:05,000 --> 00:00:04,000\r\nend before start\r\n\r\n' +
      '4\r\n00:00:06,000 --> 00:00:07,000\r\n\r\n' +
      '5\r\n00:00:08.000 --> 00:00:09.000\r\n{\\an8}top &#x41;&#66; &bogus;\r\n';
    const { cues, skipped } = parseWebVtt(srt);
    expect(skipped).toBe(2);
    expect(cues.map((c) => c.text)).toEqual(['unclosed', 'top AB &bogus;']);
    expect(cues[0]?.spans[0]?.italic).toBe(true);
    expect(cues[0]?.startSeconds).toBe(1.5);
  });

  it('accepts a cue directly after the header and cues out of order', () => {
    const { cues } = parseWebVtt(
      'WEBVTT\n00:10.000 --> 00:11.000\nlate\n\n\n\n00:01.000 --> 00:02.000 line:-1\nearly',
    );
    expect(cues.map((c) => [c.text, c.startSeconds, c.position])).toEqual([
      ['early', 1, 'bottom'],
      ['late', 10, 'bottom'],
    ]);
    expect(parseWebVtt('').cues).toEqual([]);
    expect(parseWebVtt('WEBVTT\n\n00:01.000 --> 00:02.000 line:10%\nx').cues[0]?.position).toBe(
      'top',
    );
  });

  it('parses timestamps', () => {
    expect(parseTimestamp('01:02:03.456')).toBeCloseTo(3723.456);
    expect(parseTimestamp('02:03.5')).toBe(123.5);
    expect(parseTimestamp('1:2:3,25')).toBeCloseTo(3723.25);
    expect(parseTimestamp('abc')).toBeUndefined();
    expect(parseTimestamp('12')).toBeUndefined();
    expect(parseCueText('a <b>b <i>c</b> d')).toEqual([
      { text: 'a ', italic: false, bold: false, underline: false },
      { text: 'b ', italic: false, bold: true, underline: false },
      { text: 'c', italic: true, bold: true, underline: false },
      { text: ' d', italic: true, bold: false, underline: false },
    ]);
  });
});

describe('cue index', () => {
  const cue = (start: number, end: number, text = `${start}`): SubtitleCue => ({
    startSeconds: start,
    endSeconds: end,
    text,
    spans: [],
    position: 'bottom',
  });

  it('finds overlapping cues, including long ones that started earlier', () => {
    const index = createCueIndex([cue(5, 6), cue(0, 100, 'long'), cue(10, 12), cue(11, 13)]);
    expect(index.activeAt(-1)).toEqual([]);
    expect(index.activeAt(5.5).map((c) => c.text)).toEqual(['long', '5']);
    expect(index.activeAt(11.5).map((c) => c.text)).toEqual(['long', '10', '11']);
    expect(index.activeAt(12).map((c) => c.text)).toEqual(['long', '11']);
    expect(index.activeAt(100)).toEqual([]);
    // Stable identity when nothing is active.
    expect(index.activeAt(200)).toBe(index.activeAt(300));
  });

  it('matches a linear scan on a large file', () => {
    const cues: SubtitleCue[] = [];
    for (let i = 0; i < 20_000; i++) cues.push(cue(i * 2, i * 2 + 1.5 + (i % 7 === 0 ? 5 : 0)));
    const index = createCueIndex(cues);
    for (const t of [0, 1.7, 3.2, 999.9, 14_000.5, 39_999]) {
      const expected = cues.filter((c) => c.startSeconds <= t && t < c.endSeconds);
      expect(index.activeAt(t)).toEqual(expected);
    }
  });
});
