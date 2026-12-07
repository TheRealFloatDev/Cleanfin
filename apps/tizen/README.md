# @cleanfin/tizen

Samsung-Tizen-Paket von Cleanfin: `config.xml`, Launcher-Icon und ein Skript, das aus dem
Tizen-Build von `apps/tv` ein **unsigniertes** `.wgt` baut.

> **Ungetestet.** Es stand kein Samsung-Fernseher zur Verfügung. Gebaut und per Unit-Test
> geprüft sind nur Paketstruktur, `config.xml` und der Plattform-Adapter gegen
> nachgebaute Tizen-APIs. Installation, Tasten, Wiedergabe und Bildschirmschoner sind auf
> echter Hardware nicht verifiziert.

```sh
pnpm package:tizen          # Build + apps/tizen/dist/Cleanfin_<version>_unsigned.wgt
```

Das Skript legt außerdem `apps/tizen/build/app/` an (Inhalt des Widgets), das sich direkt
mit Tizen Studio signieren lässt.

## Was das Paket enthält

| Datei             | Inhalt                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------- |
| `config.xml`      | Widget-ID, App-ID `CleanfinTV.Cleanfin`, Profil `tv-samsung`, Rechte, Einstellungen    |
| `icon.png`        | 512×423, aus `assets/brand/icon.svg` gerendert (`pnpm --filter @cleanfin/webos icons`) |
| `index.html`      | Tizen-Build (`vite build --mode tizen`): ein klassisches Skript, ohne hls.js           |
| `assets/*.js/css` | App-Bundle (Chromium-68-Syntax + Polyfills, siehe `apps/tv/README.md`)                 |

Rechte in `config.xml`:

- `http://tizen.org/privilege/internet` – Zugriff auf den Jellyfin-Server
  (zusammen mit `<access origin="*" subdomains="true"/>`, da die Serveradresse frei ist).
- `http://tizen.org/privilege/tv.inputdevice` – `tizen.tvinputdevice.registerKey()` für
  die Medientasten.

`required_version="3.0"` und der Paketname (`CleanfinTV`, genau 10 alphanumerische
Zeichen) sind Annahmen nach Samsungs Konventionen; bei Bedarf in `config.xml` ändern.

## Plattform-Unterschiede (Tizen-Build)

- **Wiedergabe:** weiterhin `<video>`, kein AVPlay. HLS spielt der Fernseher nativ
  (`hlsFactory` ist auf Tizen `null`, das Bundle enthält kein hls.js). Ob `<video>` auf
  Tizen alle Formate abspielt, die `canPlayType` meldet (HEVC/HDR/Dolby Vision, AC3/EAC3),
  ist offen; das Geräteprofil stammt aus `canPlayType`/MSE-Abfragen wie im Browser, eine
  Tizen-Fähigkeitstabelle gibt es nicht. AVPlay wäre für DV/HDR und Passthrough der
  verlässlichere Weg, bräuchte aber ein eigenes Player-Backend.
- **Tasten:** Der Adapter (`packages/platform/src/tizen.ts`) registriert beim Start
  MediaPlayPause, MediaPlay, MediaPause, MediaStop, MediaFastForward und MediaRewind
  (nur die, die `getSupportedKeys()` meldet). Zurück (10009) und Pfeiltasten brauchen
  keine Registrierung.
- **Beenden:** `tizen.application.getCurrentApplication().exit()`.
- **Bildschirmschoner:** `webapis.appcommon.setScreenSaver()`; dafür lädt der Tizen-Build
  `$WEBAPIS/webapis/webapis.js` (gibt es nur auf dem Fernseher).

## Signieren und installieren (Tizen Studio)

Samsung-Fernseher installieren nur signierte Widgets. Das Zertifikat ist an dein
Samsung-Konto und die DUID des Fernsehers gebunden und muss selbst erstellt werden.

1. [Tizen Studio](https://developer.tizen.org/development/tizen-studio/download) mit der
   CLI installieren, im Package Manager die **TV Extensions** und den
   **Samsung Certificate Extension** hinzufügen.
2. Am Fernseher den Entwicklermodus einschalten: _Apps_ öffnen, auf der Fernbedienung
   `1 2 3 4 5` eingeben, _Developer mode_ auf _On_, die IP des Rechners eintragen,
   Fernseher neu starten.
3. Fernseher verbinden: `sdb connect <IP-des-Fernsehers>` (oder im Device Manager von
   Tizen Studio). `sdb devices` muss ihn zeigen.
4. Im **Certificate Manager** ein **Samsung**-Zertifikatsprofil anlegen (Typ _TV_), dabei
   den verbundenen Fernseher auswählen, damit seine DUID im Distributor-Zertifikat steht.
5. Signieren – entweder das Verzeichnis oder das unsignierte Paket:

   ```sh
   tizen package -t wgt -s <Profilname> -- apps/tizen/build/app
   # erzeugt apps/tizen/build/app/Cleanfin.wgt
   ```

6. Installieren und starten:

   ```sh
   tizen install -n Cleanfin.wgt -- apps/tizen/build/app
   tizen run -p CleanfinTV.Cleanfin
   ```

Debuggen: Tizen Studio → _Run As → Tizen Web Application (Debug)_ oder
`sdb shell 0 debug CleanfinTV.Cleanfin` und die ausgegebene Portnummer in Chrome öffnen
(`http://<IP-des-Fernsehers>:<Port>`).

Nicht verifiziert (offene Punkte für den ersten Gerätetest): Installation des Pakets,
Netzwerkzugriff mit `access origin="*"` auf HTTP-Server im LAN, Medientasten,
Bildschirmschoner während der Wiedergabe, `visibilitychange` beim Wechsel der App,
natives HLS und Direct Play über `<video>`, Fernbedienungszeiger (Smart Remote).
