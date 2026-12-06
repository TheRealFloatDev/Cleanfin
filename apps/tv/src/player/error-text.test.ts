import type { PlaybackAttempt, PlayerError } from '@cleanfin/core';
import { describe, expect, it } from 'vitest';
import { createTranslator } from '../i18n';
import { errorDetailLines, errorMessage, lastHttpStatus } from './error-text';

const en = createTranslator('en');
const de = createTranslator('de');

const failed = (reason?: PlayerError['reason']): PlayerError => ({
  code: 'playbackFailed',
  message: 'Playback failed',
  reason,
});

describe('player error texts', () => {
  it('chooses the message by HTTP status first', () => {
    const attempts: PlaybackAttempt[] = [
      { stage: 'direct', method: 'directPlay', error: { code: 'network', httpStatus: 503 } },
      { stage: 'remux', method: 'directStream', error: { code: 'network', httpStatus: 401 } },
    ];
    expect(lastHttpStatus(attempts)).toBe(401);
    expect(errorMessage(failed('network'), attempts, en)).toBe(
      'The server refused the stream (HTTP 401). Signing in again may help.',
    );
    expect(
      errorMessage(
        failed('network'),
        [{ stage: 'direct', method: 'directPlay', error: { code: 'network', httpStatus: 404 } }],
        de,
      ),
    ).toBe('Der Server hat den Stream nicht gefunden (HTTP 404).');
    expect(
      errorMessage(
        failed('network'),
        [{ stage: 'direct', method: 'directPlay', error: { code: 'network', httpStatus: 502 } }],
        en,
      ),
    ).toBe('The server reported an error (HTTP 502).');
  });

  it('then by the classified cause, else the generic text', () => {
    expect(errorMessage(failed('stall'), [], en)).toMatch(/connection to the server was lost/);
    expect(errorMessage(failed('loadTimeout'), [], en)).toMatch(/took too long/);
    expect(errorMessage(failed('decode'), [], en)).toMatch(/could not decode/);
    expect(errorMessage(failed('notSupported'), [], en)).toBe(en.t('player.error.playbackFailed'));
    // The reason of the last failed attempt when the error has none.
    expect(
      errorMessage(
        failed(),
        [
          {
            stage: 'transcode',
            method: 'transcode',
            error: { code: 'startTimeout', reason: 'startTimeout' },
          },
        ],
        en,
      ),
    ).toMatch(/took too long/);
    expect(errorMessage({ code: 'notPlayable', message: 'x' }, [], en)).toBe(
      en.t('player.error.notPlayable'),
    );
  });

  it('lists cause, HTTP status and reason of every attempt in the details', () => {
    const lines = errorDetailLines(
      failed('network'),
      [
        {
          stage: 'direct',
          method: 'directPlay',
          error: { code: 'network', reason: 'stall', detail: 'no progress' },
        },
        { stage: 'remux', method: 'directStream', error: { code: 'network', httpStatus: 503 } },
        { stage: 'remux', method: 'directStream' },
      ],
      de,
    );
    expect(lines).toEqual([
      'playbackFailed: Playback failed',
      'Ursache: Netzwerk',
      'direct · directPlay → network (stall · no progress)',
      'remux · directStream → network (HTTP 503)',
      'remux · directStream → ok',
    ]);
  });
});
