/** Adapter-independent post-processing of {@link MediaCapabilities}. */
import type { DolbyVisionSupport, HdrFormat, MediaCapabilities, VideoCodecSupport } from './types';

function unique<T>(values: readonly T[]): T[] {
  return Array.from(new Set(values));
}

/** DV profiles as core expects them: positive integers, deduplicated, ascending, never 7. */
function cleanProfiles(profiles: readonly number[]): number[] {
  return unique(profiles)
    .filter((profile) => Number.isInteger(profile) && profile > 0 && profile !== 7)
    .sort((a, b) => a - b);
}

function limitCodecHdr(codec: VideoCodecSupport, allowed: readonly HdrFormat[]): VideoCodecSupport {
  if (codec.hdr === undefined) return codec;
  const { hdr, ...rest } = codec;
  const filtered = unique(hdr.filter((format) => allowed.includes(format)));
  return filtered.length ? { ...rest, hdr: filtered } : rest;
}

/**
 * Enforces the Dolby Vision invariants the device-profile builder in core
 * relies on:
 *
 * - `'dolbyVision'` in `hdr` ⇔ `dolbyVision` is set with at least one profile
 *   and one container. Core treats `'dolbyVision'` without `dolbyVision` as a
 *   non-DV display, so an incomplete DV claim is removed entirely.
 * - Without DV, `'dolbyVision'` appears neither in `hdr` nor in any
 *   `video[].hdr`; per-codec `hdr` only lists formats of the global `hdr`
 *   (an emptied list is removed, i.e. SDR only).
 * - DV profiles are deduplicated and sorted; profile 7 (dual layer) is never
 *   listed. DV containers are deduplicated.
 */
export function normalizeDolbyVision(caps: MediaCapabilities): MediaCapabilities {
  const { dolbyVision, ...rest } = caps;
  const support: DolbyVisionSupport | undefined = dolbyVision && {
    profiles: cleanProfiles(dolbyVision.profiles),
    containers: unique(dolbyVision.containers),
  };
  const hasDv =
    caps.hdr.includes('dolbyVision') &&
    support !== undefined &&
    support.profiles.length > 0 &&
    support.containers.length > 0;

  const hdr = unique(hasDv ? caps.hdr : caps.hdr.filter((format) => format !== 'dolbyVision'));
  return {
    ...rest,
    hdr,
    video: caps.video.map((codec) => limitCodecHdr(codec, hdr)),
    ...(hasDv ? { dolbyVision: support } : {}),
  };
}
