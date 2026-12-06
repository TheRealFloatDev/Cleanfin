/**
 * A Jellyfin server the user has connected to.
 *
 * Every entity loaded from a server carries the server's `id`, so a merged
 * multi-server view stays possible later.
 */
export interface ServerInfo {
  /** Jellyfin server id (`Id` from `/System/Info/Public`). */
  readonly id: string;
  /** Human-readable server name (`ServerName`). */
  readonly name: string;
  /**
   * Normalised base URL without trailing slash, e.g. `http://192.168.1.10:8096`
   * or `https://media.example.com/jellyfin`.
   */
  readonly address: string;
  /** Server version string, e.g. `10.11.2`. */
  readonly version: string;
}
