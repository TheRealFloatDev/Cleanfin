# @cleanfin/tizen

Samsung Tizen package of Cleanfin: `config.xml`, launcher icon and a script that builds an
**unsigned** `.wgt` from the Tizen build of `apps/tv`.

> **Untested.** No Samsung TV was available. Only the package structure, `config.xml` and
> the platform adapter (against mocked Tizen APIs) are built and covered by unit tests.
> Installation, keys, playback and the screensaver are not verified on real hardware.

```sh
pnpm package:tizen          # build + apps/tizen/dist/Cleanfin_<version>_unsigned.wgt
```

The script also creates `apps/tizen/build/app/` (the widget contents), which can be signed
directly with Tizen Studio.

## Package contents

| File              | Contents                                                                               |
| ----------------- | -------------------------------------------------------------------------------------- |
| `config.xml`      | Widget ID, app ID `CleanfinTV.Cleanfin`, profile `tv-samsung`, privileges, settings    |
| `icon.png`        | 512×423, rendered from `assets/brand/icon.svg` (`pnpm --filter @cleanfin/webos icons`) |
| `index.html`      | Tizen build (`vite build --mode tizen`): one classic script, without hls.js            |
| `assets/*.js/css` | App bundle (Chromium 68 syntax + polyfills, see [apps/tv/README.md](../tv/README.md))  |

Privileges in `config.xml`:

- `http://tizen.org/privilege/internet`: access to the Jellyfin server (together with
  `<access origin="*" subdomains="true"/>`, since the server address is user-defined).
- `http://tizen.org/privilege/tv.inputdevice`: `tizen.tvinputdevice.registerKey()` for the
  media keys.

`required_version="3.0"` and the package name (`CleanfinTV`, exactly 10 alphanumeric
characters) are assumptions based on Samsung's conventions; change them in `config.xml` if
needed.

## Platform differences (Tizen build)

- **Playback:** still `<video>`, no AVPlay. The TV plays HLS natively (`hlsFactory` is
  `null` on Tizen, the bundle contains no hls.js). Whether `<video>` on Tizen plays every
  format that `canPlayType` reports (HEVC/HDR/Dolby Vision, AC3/EAC3) is open; the device
  profile comes from `canPlayType`/MSE queries as in the browser, there is no Tizen
  capability table. AVPlay would be the more reliable path for DV/HDR and passthrough, but
  would need its own player backend.
- **Keys:** the adapter (`packages/platform/src/tizen.ts`) registers MediaPlayPause,
  MediaPlay, MediaPause, MediaStop, MediaFastForward and MediaRewind at startup (only those
  that `getSupportedKeys()` reports). Back (10009) and the arrow keys need no registration.
- **Exit:** `tizen.application.getCurrentApplication().exit()`.
- **Screensaver:** `webapis.appcommon.setScreenSaver()`; for this the Tizen build loads
  `$WEBAPIS/webapis/webapis.js` (only available on the TV).

## Sign and install (Tizen Studio)

Samsung TVs only install signed widgets. The certificate is bound to your Samsung account
and the TV's DUID and has to be created by you.

1. Install [Tizen Studio](https://developer.tizen.org/development/tizen-studio/download)
   with the CLI; in the Package Manager add the **TV Extensions** and the **Samsung
   Certificate Extension**.
2. Enable developer mode on the TV: open _Apps_, enter `1 2 3 4 5` on the remote, set
   _Developer mode_ to _On_, enter your computer's IP address and restart the TV.
3. Connect the TV: `sdb connect <tv-ip>` (or use Tizen Studio's Device Manager).
   `sdb devices` must list it.
4. In the **Certificate Manager** create a **Samsung** certificate profile (type _TV_) and
   select the connected TV so that its DUID ends up in the distributor certificate.
5. Sign either the directory or the unsigned package:

   ```sh
   tizen package -t wgt -s <profile-name> -- apps/tizen/build/app
   # creates apps/tizen/build/app/Cleanfin.wgt
   ```

6. Install and launch:

   ```sh
   tizen install -n Cleanfin.wgt -- apps/tizen/build/app
   tizen run -p CleanfinTV.Cleanfin
   ```

Debugging: Tizen Studio → _Run As → Tizen Web Application (Debug)_, or
`sdb shell 0 debug CleanfinTV.Cleanfin` and open the printed port in Chrome
(`http://<tv-ip>:<port>`).

Not verified (open points for a first device test; reports welcome): installing the
package, network access with `access origin="*"` to HTTP servers on the LAN, media keys,
screensaver during playback, `visibilitychange` when switching apps, native HLS and direct
play via `<video>`, the remote's pointer (Smart Remote).
