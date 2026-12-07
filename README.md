<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/wordmark.svg">
    <img src="assets/brand/wordmark-mono-black.svg" alt="Cleanfin" height="56">
  </picture>
</h1>

Cleanfin ist ein [Jellyfin](https://jellyfin.org)-Client für Fernseher: dunkel, ruhig,
bildbetont und für die Fernbedienung gebaut. Die Oberfläche ist eine Web-App (SolidJS +
TypeScript) auf einer festen 1920×1080-Bühne. Hauptziel ist der LG OLED55A19LA (webOS 6,
Chromium 79), installiert über den Developer Mode – **ohne Root/Jailbreak**. Dieselbe
Oberfläche läuft im Desktop-Browser und (ungetestet) auf Samsung Tizen.

**Stand:** in Entwicklung, noch kein Release auf einem Gerät abgenommen. Was nur am
Fernseher geprüft werden kann, steht in [docs/geraetetest-a1.md](docs/geraetetest-a1.md).

## Funktionen

- **Anmeldung:** Serveradresse mit eigener Bildschirmtastatur, Quick Connect (Code
  oder QR-Code fürs Handy) oder Passwort, mehrere Profile („Wer schaut?“), abgelaufene Sitzungen neu anmelden.
- **Startseite:** Hero, „Weiterschauen“, „Als Nächstes“, neue Filme/Serien,
  Kontextmenü (lange OK-Taste), Magic-Remote-Zeiger.
- **Detailseite:** Filme, Serien mit Staffeln und Folgen, Besetzung, Dateiinfo,
  Shared-Element-Übergang vom Kachelbild, Titelmusik (optional).
- **Bibliotheken:** Film- und Serienraster mit Sortierung, Genre-Filter, Sammlungen.
- **Suche:** Bildschirmtastatur oder Bluetooth-/USB-Tastatur, gruppierte Live-Ergebnisse.
- **Player:** Direct Play, Remux und Transcoding nach Geräteprofil, HDR10/HLG/Dolby
  Vision, Audio-/Untertitelwahl, Kapitel, Trickplay beim Spulen, Intro überspringen,
  nächste Folge, Wiedergabe-Info (Stream-Statistik), Fortschritts- und Stoppmeldungen.
- **Einstellungen:** Sprache, Wiedergabe, Untertitelstil mit Vorschau, Codec-Overrides,
  Dolby-Vision-in-MKV-Strategie, Geräteinfo.

|                                                                |                                                                       |
| -------------------------------------------------------------- | --------------------------------------------------------------------- |
| ![Startseite](apps/tv/docs/screenshots/home/01-startseite.png) | ![Detailseite](apps/tv/docs/screenshots/detail/01-film.png)           |
| ![Player](apps/tv/docs/screenshots/player/01-osd.png)          | ![Bibliothek](apps/tv/docs/screenshots/library/01-filme-raster.png)   |
| ![Suche](apps/tv/docs/screenshots/search/02-ergebnisse.png)    | ![Einstellungen](apps/tv/docs/screenshots/settings/01-uebersicht.png) |

## Voraussetzungen

| Was           | Anforderung                                                                         |
| ------------- | ----------------------------------------------------------------------------------- |
| Server        | Jellyfin **≥ 10.11** (ältere Server werden bei der Anmeldung abgelehnt)             |
| LG webOS      | webOS 6 (2021, Chromium 79) ist das Ziel; webOS 5 (Chromium 68) nach bestem Bemühen |
| Samsung Tizen | Paket wird gebaut, auf keinem Gerät getestet (siehe [apps/tizen](apps/tizen))       |
| Browser       | aktueller Chrome/Edge/Firefox/Safari (Entwicklung, Desktop-Nutzung)                 |
| Entwicklung   | Node.js ≥ 22.12, pnpm 10 (Version steht in `package.json` → `packageManager`)       |

## Installation auf einem LG-Fernseher (Developer Mode, ohne Jailbreak)

Der Developer Mode ist LGs offizieller Weg, eigene Apps zu installieren. Fernseher und
Rechner müssen im selben Netz sein.

1. **LG-Entwicklerkonto** auf [webostv.developer.lge.com](https://webostv.developer.lge.com)
   anlegen (kostenlos).
2. **Developer-Mode-App** aus dem LG Content Store auf dem Fernseher installieren, öffnen
   und mit dem Konto anmelden.
3. In der App **Dev Mode Status** auf _ON_ stellen; der Fernseher startet neu. Danach die
   App wieder öffnen und **Key Server** auf _ON_ stellen. Die App zeigt die IP-Adresse des
   Fernsehers und eine Passphrase (6 Zeichen).
4. **Paket bauen** (auf dem Rechner, im Repository):

   ```sh
   pnpm install
   pnpm package:webos      # → apps/webos/dist/dev.cleanfin.app_<version>_all.ipk
   ```

   Fertige Pakete gibt es auch als Artefakt jedes CI-Laufs und an jedem GitHub-Release.

5. **Fernseher einrichten** (das webOS-CLI ist eine Dev-Abhängigkeit von `apps/webos`):

   ```sh
   cd apps/webos
   pnpm exec ares-setup-device -a tv -i "host=192.168.1.50" -i "port=9922" -i "username=prisoner" -i "default=true"
   pnpm exec ares-novacom --device tv --getkey   # Passphrase aus der Developer-Mode-App eingeben
   pnpm exec ares-device --device tv --system-info   # Verbindungstest
   ```

   IP-Adresse durch die des Fernsehers ersetzen. `ares-setup-device` ohne Argumente
   fragt die Werte interaktiv ab.

6. **Installieren und starten:**

   ```sh
   pnpm exec ares-install --device tv dist/dev.cleanfin.app_0.0.1_all.ipk
   pnpm exec ares-launch --device tv dev.cleanfin.app
   ```

   Cleanfin erscheint danach auch in der App-Leiste des Fernsehers.

7. **Remote-DevTools** (Konsole, Netzwerk, Performance):

   ```sh
   pnpm exec ares-inspect --device tv --app dev.cleanfin.app --open
   ```

   Ohne `--open` wird die URL nur ausgegeben; sie in Chrome/Chromium öffnen.

**Die Developer-Mode-Sitzung läuft ab.** LG gewährt eine Sitzung von bis zu 1000 Stunden
(gut 41 Tage); die Restzeit steht in der Developer-Mode-App unter _Remain Session_. Läuft
sie ab, schaltet der Fernseher den Developer Mode beim nächsten Neustart ab und
**deinstalliert alle selbst installierten Apps, also auch Cleanfin**. Darum regelmäßig die
Developer-Mode-App öffnen und **Extend** drücken (der Fernseher muss dabei online sein;
eine bereits abgelaufene Sitzung lässt sich nicht verlängern). Alternativ von der
Kommandozeile: `pnpm exec ares-launch --device tv com.palmdts.devmode -p "extend=true"`.
Nach einer Neuinstallation müssen Server und Profile neu eingerichtet werden. Die
Geräte-ID wird beim ersten Start aus der LG-Hardware-ID abgeleitet (wenn der Fernseher
sie innerhalb von 600 ms liefert) und ist dann nach einer Neuinstallation dieselbe.

Aktualisieren: neues `.ipk` mit `ares-install` installieren (ersetzt die alte Version;
ob Profile und Einstellungen dabei erhalten bleiben, steht auf der Gerätetest-Liste).
Entfernen: `pnpm exec ares-install --device tv --remove dev.cleanfin.app`.

## Entwicklung im Browser

```sh
pnpm install
pnpm dev                # Vite-Dev-Server für apps/tv: http://localhost:5173
```

Die App braucht einen Jellyfin-Server. Zum Ausprobieren eignet sich der öffentliche
Demo-Server `https://demo.jellyfin.org/stable` (Benutzer `demo`, leeres Passwort). Bedienung
mit Pfeiltasten, Enter (OK), Escape/Backspace (Zurück), Leertaste (Play/Pause); die Maus
entspricht dem Magic-Remote-Zeiger. In Entwicklungs-Builds blendet `Ctrl+Shift+D` oder
`F9` ein Debug-Overlay ein (FPS, Eingabemodus, Fokus, Router-Stapel).

Ohne Anmeldung durch die Oberfläche klicken: `apps/tv/scripts/dev-profile.mjs` holt ein
Profil vom Demo-Server, das der Dev-Build beim Start übernimmt (Details im Skript). Die
UI-Bausteine allein zeigt die Komponenten-Vorschau mit Demodaten, ganz ohne Server:
`pnpm --filter @cleanfin/ui dev`.

## Skripte

| Befehl               | Zweck                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------ |
| `pnpm dev`           | Dev-Server (apps/tv)                                                                       |
| `pnpm lint`          | ESLint inkl. Chromium-79-API-Prüfung, CSS-Prüfung für Chromium 79                          |
| `pnpm typecheck`     | TypeScript in allen Paketen und Tooling                                                    |
| `pnpm test`          | Vitest, alle Pakete                                                                        |
| `pnpm format:check`  | Prettier (`pnpm format` schreibt)                                                          |
| `pnpm build`         | Browser-Build (`apps/tv/dist`), webOS- und Tizen-Build (`apps/tv/build/*`), Bundle-Prüfung |
| `pnpm package:webos` | Build + `.ipk` (`apps/webos/dist`)                                                         |
| `pnpm package:tizen` | Build + unsigniertes `.wgt` (`apps/tizen/dist`)                                            |
| `pnpm package`       | Build + beide Pakete                                                                       |

`pnpm --filter @cleanfin/webos icons` schreibt die TV-Icons und das Startbild aus
`assets/brand/`: das Startbild wird aus den PNG-Exporten kopiert, die webOS-Icons (nur das Zeichen,
transparent; die Kachel füllt webOS mit `iconColor`) und das Tizen-Icon (512×423) werden mit
Playwright-Chromium gerendert.

CI (`.github/workflows/ci.yml`) führt bei jedem Push Lint, Format, Typecheck, Tests,
Build und Paketierung aus und hängt `.ipk`, `.wgt` und den Web-Build als Artefakte an.
Ein Tag `v1.2.3` startet `.github/workflows/release.yml`: Version aus dem Tag in
`package.json`, `appinfo.json` und `config.xml` schreiben, bauen, `.ipk` und `.wgt` an ein
GitHub-Release hängen (Tags mit `-`, z. B. `v1.0.0-rc.1`, werden Vorabversionen; die
TV-Pakete bekommen dann `1.0.0`).

## Projektstruktur

```
packages/
  core/       Logik ohne UI/DOM: Jellyfin-API, Anmeldung, Profile, Geräteprofil, Player-Zustandsmaschine
  platform/   Plattform-Schnittstelle + Adapter (Browser, webOS, Tizen): Tasten, Speicher, Codecs
  focus/      Räumliche Navigation (D-Pad, Zeiger, Tastenwiederholung) + Solid-Bindings
  ui/         Design-Tokens, Bewegung, Solid-Komponenten, Bildschirmtastatur
apps/
  tv/         Die App (Vite): Bildschirme, Router, Player, Einstellungen, i18n (de/en)
  webos/      appinfo.json, Icons, .ipk-Paketierung
  tizen/      config.xml, Icon, .wgt-Paketierung
assets/brand/ Logo (SVG, PNG-Exporte) und Markenregeln (BRAND.md)
docs/         Gerätetest-Checkliste
```

## Architektur

- Die Workspace-Pakete werden als TypeScript-Quellen eingebunden; Vite bündelt alles in
  `apps/tv` zu **einem klassischen Skript** (kein `type="module"`, keine dynamischen
  Importe), weil webOS die App von `file://` lädt.
- Drei Builds: Browser (`dist/`, mit hls.js, Chromium 79), webOS und Tizen
  (`build/webos`, `build/tizen`: ohne hls.js – TVs spielen HLS nativ –, Syntax für
  Chromium 68 plus kleine Polyfills). `apps/tv/scripts/verify-bundle.mjs` prüft das.
- `@cleanfin/core` entscheidet anhand der Geräte-Fähigkeiten aus `@cleanfin/platform`
  über Direct Play, Remux oder Transcoding und steuert die Wiedergabe; `apps/tv` liefert
  das `<video>`-Backend und die Oberfläche.
- Fokus und Eingabe laufen über `@cleanfin/focus` (eigene Tastenwiederholung, lange
  OK-Taste, Magic Remote), die Bausteine kommen aus `@cleanfin/ui`.

Details: [core](packages/core/README.md) · [platform](packages/platform/README.md) ·
[focus](packages/focus/README.md) · [ui](packages/ui/README.md) ·
[tv](apps/tv/README.md) · [tizen](apps/tizen/README.md)

## Lizenz

[GPL-3.0-only](LICENSE)
