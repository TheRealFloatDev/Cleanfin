import type { BaseItemDto } from '../api/dto';
import type { ApiClient } from '../http/client';
import type { UserSession } from '../session';

/** A theme song of a movie or show (an audio item). */
export interface ThemeSong {
  readonly id: string;
  readonly name: string;
  readonly durationSeconds?: number;
}

interface ThemeMediaResultDto {
  readonly Items?: readonly BaseItemDto[] | null;
}

/**
 * Theme songs of an item (`GET /Items/{id}/ThemeSongs`). For episodes and
 * seasons the show's songs are returned (`inheritFromParent`). Empty when
 * the item has none.
 */
export async function getThemeSongs(
  session: UserSession,
  itemId: string,
  options: { signal?: AbortSignal } = {},
): Promise<ThemeSong[]> {
  const result = await session.api.get<ThemeMediaResultDto | undefined>(
    `/Items/${encodeURIComponent(itemId)}/ThemeSongs`,
    {
      query: { userId: session.userId, inheritFromParent: true },
      signal: options.signal,
    },
  );
  const songs: ThemeSong[] = [];
  for (const dto of result?.Items ?? []) {
    if (!dto.Id) continue;
    const ticks = dto.RunTimeTicks;
    songs.push({
      id: dto.Id,
      name: dto.Name ?? '',
      ...(typeof ticks === 'number' && ticks > 0 ? { durationSeconds: ticks / 10_000_000 } : {}),
    });
  }
  return songs;
}

/**
 * Stream URL of a theme song for an `<audio>` element (token in the URL).
 * `/Audio/{id}/universal` plays MP3/AAC/FLAC/Vorbis files directly and
 * transcodes anything else to MP3 over plain HTTP.
 */
export function themeSongUrl(api: ApiClient, songId: string, userId: string): string {
  return api.url(
    `/Audio/${encodeURIComponent(songId)}/universal`,
    {
      userId,
      deviceId: api.device.deviceId,
      container: ['mp3', 'aac', 'm4a|aac', 'flac', 'webma', 'webm|webm', 'ogg'],
      transcodingContainer: 'mp3',
      transcodingProtocol: 'http',
      audioCodec: 'mp3',
      maxStreamingBitrate: 320_000,
    },
    { withToken: true },
  );
}
