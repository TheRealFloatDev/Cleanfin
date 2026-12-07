// Tolerant WebVTT parser (no DOM). Jellyfin delivers all text subtitles
// (SRT, VTT, mov_text, …) converted to WebVTT; this also accepts SRT-ish input
// (no header, `,` as decimal separator, cue numbers).

/** A run of text with uniform styling. `\n` appears as its own `text`. */
export interface CueSpan {
  readonly text: string;
  readonly italic: boolean;
  readonly bold: boolean;
  readonly underline: boolean;
}

export interface SubtitleCue {
  readonly id?: string | undefined;
  readonly startSeconds: number;
  readonly endSeconds: number;
  /** Plain text, lines separated by `\n`. */
  readonly text: string;
  /** Styled runs (from `<i>`, `<b>`, `<u>`); other tags are dropped. */
  readonly spans: readonly CueSpan[];
  /** Vertical placement from the `line` setting: `top` for lines in the upper half. */
  readonly position: 'top' | 'bottom';
}

export interface WebVttParseResult {
  /** Cues sorted by start (then end). */
  readonly cues: readonly SubtitleCue[];
  /** Number of blocks that could not be parsed (skipped). */
  readonly skipped: number;
}

const TIMING =
  /^\s*((?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d+)?)\s*-->\s*((?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d+)?)(.*)$/;

/** `01:02:03.456`, `02:03.456`, `01:02:03,456` → seconds; `undefined` if invalid. */
export function parseTimestamp(value: string): number | undefined {
  const parts = value.trim().replace(',', '.').split(':');
  if (parts.length < 2 || parts.length > 3) return undefined;
  let seconds = 0;
  for (const part of parts) {
    const n = Number(part);
    if (part === '' || !Number.isFinite(n) || n < 0) return undefined;
    seconds = seconds * 60 + n;
  }
  return seconds;
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  lrm: '‎',
  rlm: '‏',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name: string) => {
    if (name.startsWith('#')) {
      const code =
        name[1] === 'x' || name[1] === 'X'
          ? parseInt(name.slice(2), 16)
          : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return ENTITIES[name.toLowerCase()] ?? match;
  });
}

/** Parses cue text with `<i>`, `<b>`, `<u>` into spans; drops other tags; tolerates unclosed tags. */
export function parseCueText(raw: string): CueSpan[] {
  const spans: CueSpan[] = [];
  const style = { i: 0, b: 0, u: 0 };
  const push = (text: string): void => {
    if (text === '') return;
    const span: CueSpan = {
      text,
      italic: style.i > 0,
      bold: style.b > 0,
      underline: style.u > 0,
    };
    const prev = spans[spans.length - 1];
    if (
      prev?.italic === span.italic &&
      prev.bold === span.bold &&
      prev.underline === span.underline
    ) {
      spans[spans.length - 1] = { ...prev, text: prev.text + text };
    } else {
      spans.push(span);
    }
  };
  // `{\an8}`-style ASS overrides sometimes survive conversion: drop them.
  const source = raw.replace(/\{\\[^}]*\}/g, '');
  // Only real tags: `<name…>` (name starts with a letter, then classes
  // `.x` and/or an annotation after whitespace), `</name>`, and timestamp
  // tags `<00:01.000>`. A literal `<` (`5 < 6`) is text.
  const tag =
    /<(\/?)([a-z][a-z0-9]*)(?:\.[^\s.<>]+)*(?:[ \t][^<>]*)?>|<(?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?>/gi;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = tag.exec(source)) !== null) {
    push(decodeEntities(source.slice(last, match.index)));
    last = match.index + match[0].length;
    const closing = match[1] === '/';
    const name = (match[2] ?? '').toLowerCase();
    if (name === 'i' || name === 'b' || name === 'u') {
      style[name] = closing ? Math.max(0, style[name] - 1) : style[name] + 1;
    }
  }
  push(decodeEntities(source.slice(last)));
  return spans;
}

/** `line:` setting → top/bottom. Numbers count from the top (`line:0`), negative ones from the bottom. */
function cuePosition(settings: string): 'top' | 'bottom' {
  const line = /(?:^|\s)line:([^\s,]+)/.exec(settings)?.[1];
  if (line === undefined) return 'bottom';
  if (line.endsWith('%')) {
    const percent = Number(line.slice(0, -1));
    return Number.isFinite(percent) && percent < 50 ? 'top' : 'bottom';
  }
  const n = Number(line);
  // Small positive line numbers are near the top; negative ones near the bottom.
  return Number.isFinite(n) && n >= 0 && n < 8 ? 'top' : 'bottom';
}

/**
 * Parses a WebVTT document. Never throws: broken blocks are skipped and
 * counted, missing header / SRT-style timestamps / CRLF are accepted.
 */
export function parseWebVtt(input: string): WebVttParseResult {
  const text = (input.startsWith('\uFEFF') ? input.slice(1) : input).replace(/\r\n?/g, '\n');
  const blocks = text.split(/\n[ \t]*\n/);
  const cues: SubtitleCue[] = [];
  let skipped = 0;

  for (const [blockIndex, block] of blocks.entries()) {
    const lines = block.split('\n');
    // Drop leading blank lines left by runs of empty lines.
    while (lines.length > 0 && lines[0]?.trim() === '') lines.shift();
    if (lines.length === 0) continue;
    const first = lines[0] ?? '';
    if (blockIndex === 0 && first.startsWith('WEBVTT')) {
      // The header block may be followed by a cue without a blank line (broken files).
      const timingAt = lines.findIndex((l) => l.includes('-->'));
      if (timingAt < 0) continue;
      lines.splice(0, timingAt);
    }
    if (/^(NOTE|STYLE|REGION)(\s|$)/.test(lines[0] ?? '')) continue;

    const timingIndex = lines.findIndex((l) => l.includes('-->'));
    if (timingIndex < 0 || timingIndex > 1) {
      skipped++;
      continue;
    }
    const timing = TIMING.exec(lines[timingIndex] ?? '');
    const start = timing ? parseTimestamp(timing[1] ?? '') : undefined;
    const end = timing ? parseTimestamp(timing[2] ?? '') : undefined;
    if (start === undefined || end === undefined || !(end > start)) {
      skipped++;
      continue;
    }
    const payload = lines
      .slice(timingIndex + 1)
      .join('\n')
      .replace(/\s+$/, '');
    const spans = parseCueText(payload);
    const plain = spans.map((s) => s.text).join('');
    if (plain.trim() === '') continue;
    cues.push({
      id: timingIndex === 1 ? lines[0]?.trim() : undefined,
      startSeconds: start,
      endSeconds: end,
      text: plain,
      spans,
      position: cuePosition(timing?.[3] ?? ''),
    });
  }
  cues.sort((a, b) => a.startSeconds - b.startSeconds || a.endSeconds - b.endSeconds);
  return { cues, skipped };
}

/**
 * Fast "which cues are visible at t" lookup for large files: binary search
 * over the cues sorted by start plus a running maximum of end times, so only
 * cues that can still overlap `t` are inspected. Unusually long cues (a sign
 * shown for the whole film, karaoke headers) are kept in a separate list that
 * is scanned linearly; otherwise one of them would keep the running maximum
 * high and turn every lookup after it into a walk back to its position.
 */
export interface CueIndex {
  readonly cues: readonly SubtitleCue[];
  /** Cues with `start <= t < end`, in start order. */
  activeAt(seconds: number): readonly SubtitleCue[];
}

const NONE: readonly SubtitleCue[] = [];

/** Cues longer than this many times the median duration (and > 30 s) count as long. */
const LONG_CUE_FACTOR = 4;
const LONG_CUE_MIN_SECONDS = 30;

export function createCueIndex(cues: readonly SubtitleCue[]): CueIndex {
  const sorted = [...cues].sort(
    (a, b) => a.startSeconds - b.startSeconds || a.endSeconds - b.endSeconds,
  );
  const durations = sorted.map((c) => c.endSeconds - c.startSeconds).sort((a, b) => a - b);
  const median = durations[durations.length >> 1] ?? 0;
  const longThreshold = Math.max(LONG_CUE_MIN_SECONDS, median * LONG_CUE_FACTOR);
  const short: SubtitleCue[] = [];
  const long: SubtitleCue[] = [];
  for (const cue of sorted) {
    (cue.endSeconds - cue.startSeconds > longThreshold ? long : short).push(cue);
  }
  const shortEnds: number[] = [];
  const maxEnd: number[] = [];
  let running = -Infinity;
  for (const cue of short) {
    shortEnds.push(cue.endSeconds);
    running = Math.max(running, cue.endSeconds);
    maxEnd.push(running);
  }
  const order = new Map<SubtitleCue, number>();
  sorted.forEach((cue, i) => order.set(cue, i));
  return {
    cues: sorted,
    activeAt(t) {
      // Last short cue starting at or before t.
      let lo = 0;
      let hi = short.length - 1;
      let last = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if ((short[mid]?.startSeconds ?? Infinity) <= t) {
          last = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      let result: SubtitleCue[] | undefined;
      for (let i = last; i >= 0 && (maxEnd[i] ?? -Infinity) > t; i--) {
        const cue = short[i];
        if (cue && (shortEnds[i] ?? -Infinity) > t) (result ??= []).push(cue);
      }
      let fromLong: SubtitleCue[] | undefined;
      for (const cue of long) {
        if (cue.startSeconds > t) break;
        if (cue.endSeconds > t) (fromLong ??= []).push(cue);
      }
      if (!result && !fromLong) return NONE;
      const all = [...(result ?? []).reverse(), ...(fromLong ?? [])];
      if (result && fromLong) all.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
      return all;
    },
  };
}
