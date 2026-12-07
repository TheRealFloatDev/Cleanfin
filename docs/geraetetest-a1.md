# Gerätetest LG OLED55A19LA (webOS 6)

Checkliste für den ersten Test auf dem Zielgerät. Sie sammelt alles, was im Code und in
den Paket-READMEs als „nur am Fernseher prüfbar“ markiert ist. Jeder Punkt: **Tun** –
**Erwartet** – **Notieren**. Abweichungen mit Uhrzeit notieren, damit sich Server-Log
(Jellyfin → Dashboard → Protokolle) und DevTools-Konsole zuordnen lassen.

## 0. Vorbereitung

- Paket: `pnpm package:webos`, Installation wie im [README](../README.md#installation-auf-einem-lg-fernseher-developer-mode-ohne-jailbreak).
  Commit-Hash und Firmware-Version (Einstellungen → Allgemein → Über dieses TV-Gerät)
  notieren.
- Jellyfin ≥ 10.11 im LAN, Ethernet am Fernseher bevorzugt (WLAN-Werte getrennt
  notieren). Einmal per HTTP-IP (`http://192.168.x.y:8096`), einmal per HTTPS-Name testen.
- Testmedien (je eine Datei, Namen notieren):

  | Kürzel | Inhalt                                                                  |
  | ------ | ----------------------------------------------------------------------- |
  | M1     | 4K HEVC Main10 HDR10, MKV, EAC3 5.1 Atmos (Remux, 50–80 Mbit/s)         |
  | M2     | Dolby Vision Profil 5, MP4 und MKV                                      |
  | M3     | Dolby Vision Profil 8.1 (HDR10-kompatibel), MKV und MP4                 |
  | M4     | Dolby Vision Profil 7 (UHD-BD-Remux, MKV)                               |
  | M5     | 1080p H.264, MKV: Audio AC3 5.1 + DTS 5.1 + AAC Stereo, SRT + PGS + ASS |
  | M6     | 1080p H.264 MP4 mit TrueHD/Atmos (oder MKV), externe `.srt`/`.vtt`      |
  | M7     | Serie mit Intro-Segmenten (Intro-Skipper-Plugin) und Trickplay-Bildern  |
  | M8     | Film mit Titelmusik (`theme.mp3`)                                       |

- **Wiedergabe-Info** (Statistik-Overlay): im Player OK lange drücken oder Einstellungen →
  Erweitert → Wiedergabe-Info. Bei jedem Wiedergabetest notieren: _Methode_
  (Direktwiedergabe / Remux / Transkodierung), _Rückfallstufe_ und _Versuche_, _Gründe_
  (Transcode-Gründe), _Engine_ (HTML5-Video / Natives HLS), Container, Video- und
  Audiocodec, _Dynamikumfang_, _Verarbeitung_ (durchgereicht / neu kodiert /
  Passthrough), _Puffer_, _Verlorene Bilder_ („x von y“).
- **DevTools:** `pnpm exec ares-inspect --device tv --app dev.cleanfin.app --open` (aus
  `apps/webos`). Konsole offen lassen; Fehler und Warnungen mit `[cleanfin]` kopieren.
- **Ressourcen:** `pnpm exec ares-device --device tv -r -id dev.cleanfin.app -t 2`
  (CPU/Speicher alle 2 s, mit `-s datei.csv` speichern).

## 1. Installation und Start

- [ ] **Paket installieren.** _Tun:_ `ares-install`, dann `ares-launch`. _Erwartet:_
      keine Fehler; Icon (weißes „C“ auf Schwarz) in der App-Leiste, wirkt auf dem
      schwarzen Kachelhintergrund sauber. _Notieren:_ Dauer der Installation, Aussehen
      von Icon/Kachel.
- [ ] **Kaltstart.** _Tun:_ App aus der App-Leiste starten, Zeit bis zur ersten
      bedienbaren Seite stoppen. _Erwartet:_ Splash (Logo auf Schwarz), dann Willkommen
      bzw. „Wer schaut?“ in < 3 s. _Notieren:_ Zeit Splash → UI, Konsolenfehler.
- [ ] **Schrift.** _Erwartet:_ LG Smart UI (Systemschrift, erste in der Font-Liste);
      Umlaute, „…“, „·“, „–“ korrekt. _Notieren:_ welche Schrift (DevTools → Elements →
      Computed → Rendered Fonts).
- [ ] **Systemdaten und Luna.** _Tun:_ Einstellungen → Gerät & App. _Erwartet:_ Modell
      `OLED55A19LA`, webOS 6, Geräteliste im Jellyfin-Dashboard zeigt „LG OLED55A19LA“.
      Luna-Fehler fängt der Adapter still ab; deshalb beide Aufrufe direkt in der
      Konsole prüfen (Snippet unten). _Notieren:_ Modell, webOS-Version und Quelle, UHD;
      beide Antworten (`returnValue`, ggf. `errorCode`/`errorText` – Developer-Mode-App
      ohne Sonderrechte; `requiredACG` wird auf webOS 6 laut LG ignoriert);
      `localStorage.getItem('cleanfin:deviceId')` beginnt mit `lg-` (Hardware-ID) oder
      `cf-` (Zufall: Luna zu langsam oder abgelehnt)?
- [ ] **webOS-Version aus Chromium.** Der A1 meldet `platformVersionMajor` 3 (das ist
      die Firmware-Hauptversion 03.x, nicht webOS). Cleanfin liest die Version deshalb
      zuerst aus dem Chromium im User-Agent (79 → webOS 6), dann aus `sdkVersion`, und
      `platformVersionMajor` nur, wenn der Wert plausibel ist (≥ 4). _Erwartet:_ Gerät &
      App zeigt „webOS 6“, Quelle User-Agent; auf der Codec-Seite steht AV1 in der
      Liste (webOS 6 dekodiert AV1 bis 4K). _Notieren:_ angezeigte Version und Quelle,
      Firmware, Chromium-Version, ob AV1 aufgeführt ist; mit einem AV1-Titel prüfen, ob
      er direkt abgespielt wird.

  ```js
  function luna(uri, params) {
    var b = new PalmServiceBridge();
    b.onservicecallback = function (m) {
      console.log(uri, m);
    };
    b.call(uri, JSON.stringify(params));
  }
  luna('luna://com.webos.service.sm/deviceid/getIDs', { idType: ['LGUDID'] });
  luna('luna://com.webos.service.tv.systemproperty/getSystemInfo', { keys: ['modelName', 'UHD'] });
  ```

- [ ] **Update über bestehende Installation.** _Tun:_ Version hochzählen, erneut
      `ares-install`. _Erwartet:_ Profile, Server und Einstellungen bleiben. _Notieren:_
      was erhalten bleibt.
- [ ] **Developer-Mode-Sitzung.** _Notieren:_ Restzeit in der Developer-Mode-App;
      Erinnerung zum Verlängern (Extend) setzen, spätestens nach 4 Wochen.

## 2. Anmeldung und Netzwerk

- [ ] **Server per HTTP-IP.** _Erwartet:_ Hinweis zu unverschlüsselter Verbindung,
      danach Verbindung. _Notieren:_ Fehlermeldungen.
- [ ] **Quick Connect und Passwort.** _Erwartet:_ beide Wege funktionieren; der Code
      erneuert sich. Der QR-Code lässt sich vom Sofa aus mit dem Handy scannen, öffnet die
      Quick-Connect-Seite des Servers mit eingetragenem Code und folgt einem neuen Code.
- [ ] **Abgelaufenes Token (401 ohne CORS).** _Tun:_ im Jellyfin-Dashboard das Gerät
      abmelden/Token löschen, App neu starten. _Erwartet:_ Cleanfin erkennt die
      abgelaufene Sitzung (Profil „neu anmelden“) statt „Server nicht erreichbar“. Die
      App läuft von `file://`; Jellyfin schickt bei 401 teils keine CORS-Header, dann
      sieht die App nur einen Netzwerkfehler und klärt per Token-Probe. _Notieren:_
      angezeigter Zustand, Konsole.
- [ ] **Server aus.** _Erwartet:_ verständlicher Fehler, nach Neustart des Servers
      Erholung ohne App-Neustart.

## 3. Navigation und Performance

- [ ] **FPS messen.** _Tun:_ DevTools → ⋮ → More tools → Rendering → _FPS meter_
      (in neueren DevTools „Frame Rendering Stats“) einschalten; alternativ Performance →
      Aufnahme (5–10 s) während des Scrollens. Startseite: Reihe nach rechts halten,
      Reihen nach unten halten, Hero-Wechsel abwarten. _Erwartet:_ ≥ 50 fps beim
      Halten, keine Hänger > 100 ms. _Notieren:_ FPS-Spanne je Ansicht (Startseite,
      Bibliotheksraster beim schnellen Scrollen, Detailseite, Suche), längste Frames
      aus der Performance-Aufnahme.
- [ ] **Shared-Element-Flug.** _Tun:_ Kachel → OK (Film), mehrfach, auch direkt nach
      dem Scrollen. _Erwartet:_ Backdrop fliegt flüssig zur Detailseite; ist das Bild
      nach 150 ms noch nicht dekodiert (`img.decode()`), öffnet die Seite mit normalem
      Übergang statt eines leeren Rahmens. _Notieren:_ wie oft der Flug ausfällt,
      Ruckler.
- [ ] **Ebenen/GPU-Speicher.** _Tun:_ DevTools → Layers (bzw. Rendering → _Layer
      borders_) auf Startseite, Detailseite, Player-OSD. _Erwartet:_ wenige
      Compositing-Layer, keine riesigen Layer außer Bühne/Video. _Notieren:_ Anzahl
      Layer, geschätzter Speicher (Layers-Panel), Speicher aus `ares-device -r` nach
      10 min Navigation (wächst er stetig?).
- [ ] **Unschärfe (`backdrop-filter`).** Derzeit nutzt kein Bildschirm echte
      Unschärfe. Falls eingeschaltet (`blur` an `TopBar`/`Glass`): FPS mit/ohne
      vergleichen.
- [ ] **Tastenwiederholung.** _Tun:_ Pfeil gedrückt halten (Reihe, Raster mit vielen
      Einträgen). _Erwartet:_ Wiederholung startet nach ~400 ms, beschleunigt, stoppt
      sofort beim Loslassen (kein Nachlaufen). _Notieren:_ Abstand der OS-Wiederholungen
      der LG-Fernbedienung (Konsole: `keydown` mit `repeat`), Nachlaufen.
- [ ] **Lange OK-Taste.** _Tun:_ OK auf einer Kachel ≥ 0,5 s halten. _Erwartet:_
      Kontextmenü, kein zusätzliches Öffnen der Detailseite. Kurz drücken öffnet.
      _Notieren:_ ob die Schwelle (500 ms) sich natürlich anfühlt; Fehlauslösungen.
- [ ] **Zurück-Taste.** _Erwartet:_ geht eine Ebene zurück; auf der Startseite
      Beenden-Dialog („Bleiben“ fokussiert). Kein Systemdialog von webOS
      (`disableBackHistoryAPI: true`). _Notieren:_ Abweichungen.
- [ ] **Medientasten.** _Tun:_ Play, Pause, Stopp, Vor-/Zurückspulen auf der
      Fernbedienung (falls vorhanden) und über ein HDMI-CEC/BT-Gerät. _Notieren:_
      `keyCode` jeder Taste (Konsole) und ob sie wirken.

## 4. Magic Remote (Zeiger)

- [ ] **Zeiger an/aus.** _Tun:_ Fernbedienung bewegen, dann Pfeiltaste. _Erwartet:_
      Hover-Modus mit Zeiger; nach Pfeiltaste verschwindet der Zeiger und der Fokus
      bleibt, wo er war (`cursorStateChange`). _Notieren:_ Verzögerungen.
- [ ] **Doppelte Auswahl.** _Tun:_ mit sichtbarem Zeiger auf eine Kachel OK drücken.
      _Erwartet:_ genau eine Aktion. Die Magic Remote sendet `keydown(OK)` → `click` →
      `keyup(OK)`; der Klick (auch bis 100 ms nach dem Loslassen) wird ignoriert.
      _Notieren:_ jede doppelte Aktion (zwei Seiten geöffnet, Menü + Seite).
- [ ] **Rad.** _Tun:_ Scrollrad in Reihen, Raster, Detailseite. _Erwartet:_ scrollt die
      Gruppe unter dem Zeiger. _Notieren:_ Richtung, Geschwindigkeit.
- [ ] **Zeiger im Player.** _Erwartet:_ Zeitleiste anklickbar, Trickplay-Vorschau
      beim Überfahren.

## 5. Tastatur, IME, Suche

- [ ] **Kein System-IME.** _Tun:_ Serveradresse, Passwort, Suche. _Erwartet:_ nur die
      Cleanfin-Bildschirmtastatur, nie die webOS-Tastatur (es gibt keine
      `<input>`-Elemente). _Notieren:_ jedes Auftauchen der Systemtastatur.
- [ ] **Bluetooth-/USB-Tastatur.** _Tun:_ Tastatur koppeln, in der Suche tippen,
      Rücktaste, Enter, Pfeile. _Erwartet:_ Buchstaben landen im Suchfeld, Rücktaste
      löscht (nicht „Zurück“), Ergebnisse aktualisieren sich live. _Notieren:_ Umlaute,
      Sondertasten, Verzögerung.

## 6. Wiedergabe-Matrix

Für jede Zeile: abspielen, 2 min laufen lassen, einmal spulen, Wiedergabe-Info
abfotografieren. Spalte „Notieren“ immer zusätzlich: Methode, Gründe, Codecs,
Dynamikumfang, verlorene Bilder, Startzeit (OK → erstes Bild).

| Test                     | Medien / Einstellung                                                          | Erwartet                                                                                                                                                     |
| ------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 4K HEVC HDR10            | M1                                                                            | Direktwiedergabe, HDR-Signal (TV zeigt HDR-Logo/-Modus), < 0,1 % verlorene Bilder                                                                            |
| DV P5 MP4                | M2 (MP4)                                                                      | Direktwiedergabe als Dolby Vision (TV zeigt DV-Logo), Farben korrekt                                                                                         |
| DV P5 MKV – `remux`      | M2 (MKV), Einstellungen → Erweitert → Dolby Vision in MKV: _Umwandeln_ (Std.) | Remux (Direct Stream) in HLS/MP4, DV bleibt erhalten; webOS < 25 stellt DV in MKV nicht als DV dar                                                           |
| DV P5 MKV – `hdr10…`     | dieselbe Datei, _Als HDR10 abspielen_                                         | P5 hat keine HDR10-Basis und wird weiter per Remux geliefert (wie _Umwandeln_), keine grün/lila Farben                                                       |
| DV P5 MKV – `direct`     | dieselbe Datei, _Direkt abspielen_                                            | Vergleichstest: Direktwiedergabe; vermutlich falsche Farben (DV in MKV wird nicht als DV dekodiert) – Befund notieren                                        |
| DV P8 MKV – je Strategie | M3 (MKV) mit allen drei Strategien                                            | _Umwandeln_: DV über Remux; _HDR10_: Direktwiedergabe als HDR10; _Direkt_: HDR10 oder DV? notieren                                                           |
| DV P8 MP4                | M3 (MP4)                                                                      | Direktwiedergabe als DV (Profil 8 ist eine Annahme aus jellyfin-web)                                                                                         |
| DV P7                    | M4                                                                            | nie als DV gemeldet: HDR10-Basis direkt oder Transkodierung; keine Farbfehler                                                                                |
| EAC3 Atmos Passthrough   | M1 über eARC (HDMI 3) an AVR/Soundbar, TV-Ton: Passthrough/Auto               | _Verarbeitung: Bitstream_, AVR zeigt Dolby Atmos; Passthrough ist laut Datenblatt möglich, in einer Web-App aber unbestätigt                                 |
| AC3                      | M5, Spur AC3                                                                  | Direktwiedergabe, 5.1 am AVR                                                                                                                                 |
| DTS                      | M5, Spur DTS                                                                  | DTS wird nie automatisch gemeldet: Audio-Transkodierung (Grund „Audiocodec nicht unterstützt“). Danach Codecs → DTS _Immer an_, Neustart: spielt der TV DTS? |
| TrueHD                   | M6                                                                            | Audio-Transkodierung (TrueHD wird nicht gemeldet)                                                                                                            |
| AAC                      | M5, Spur AAC                                                                  | Direktwiedergabe                                                                                                                                             |
| SRT/VTT                  | M5 SRT, M6 externe `.srt`/`.vtt`                                              | Text, von Cleanfin dargestellt; kein Transcode; Stil aus den Einstellungen                                                                                   |
| PGS/ASS                  | M5 PGS und ASS; _Untertitel automatisch einbrennen_ aus/an                    | aus: Textfassung oder keine; an: _Vom Server eingebrannt_, Video-Transkodierung                                                                              |

- [ ] **Startposition und `mediaOption`.** Direkte Dateien bekommen auf webOS die
      Startposition als `<source>` mit `mediaOption` (`transmission.playTime.start`).
      _Tun:_ Film bei 45 min fortsetzen. _Erwartet:_ startet an der Stelle, kein Sprung
      von 0. _Notieren:_ Abweichung in Sekunden; `error`-Events am `<source>` in der
      Konsole.
- [ ] **Fehlerdiagnose per `HEAD`.** _Tun:_ eine Direktwiedergabe erzwingen, die der TV
      nicht kann (z. B. Codecs → DTS _Immer an_, falls der DTS-Test oben scheitert).
      _Erwartet:_ Rückfall auf Remux/Transkodierung; vorher fragt der Player per
      `HEAD` den Server nach dem HTTP-Status der Medien-URL. _Notieren:_ Dauer bis zum
      Rückfall, angezeigter Grund, `HEAD`-Anfrage und Status im Network-Tab,
      `error`-Events in der Konsole.
- [ ] **Lade-/Stall-Timeouts mit 4K-Remux.** _Tun:_ M2/M3 (MKV) mit _Umwandeln_ =
      4K-Remux über HLS, einmal per Ethernet, einmal per WLAN. _Erwartet:_ der erste
      Start eines Remux darf bis 60 s dauern (`encodedLoadTimeoutMs`), Direktwiedergabe
      bis 30 s (`loadTimeoutMs`); Puffern ohne Fortschritt > 30 s (`stallTimeoutMs`)
      lädt an derselben Stelle neu. _Notieren:_ tatsächliche Startzeit, Puffer-Werte, ob
      ein Timeout fälschlich auslöst oder zu spät greift.

## 7. Player-Funktionen

- [ ] **Audiospur wechseln bei Direktwiedergabe.** _Tun:_ M5 direkt abspielen, im
      Panel (Pfeil runter) AC3 → AAC → AC3. _Erwartet:_ Wechsel ohne Neustart des
      Streams (`video.audioTracks`). _Notieren:_ ob `video.audioTracks` existiert
      (Konsole: `document.querySelector('video').audioTracks.length`), ob die
      Reihenfolge der Stream-Reihenfolge der Datei entspricht, ob wirklich die gewählte
      Sprache hörbar ist. Klappt es nicht, muss der Default
      `capabilityOverrides.canSwitchAudioTracks` (packages/platform) auf `false`; dann
      startet ein Spurwechsel den Stream neu (in den Einstellungen gibt es dafür keinen
      Schalter).
- [ ] **Fortsetzen-Genauigkeit.** _Tun:_ bei 12:34 stoppen (Zurück), Detailseite →
      Fortsetzen. _Erwartet:_ ±2 s; Jellyfin-Web zeigt denselben Fortschritt.
      _Notieren:_ Abweichung.
- [ ] **Trickplay.** _Tun:_ M7, Pfeil rechts halten. _Erwartet:_ Vorschaubilder
      folgen der Scrub-Position flüssig, Freigabe springt dorthin. Halten-Erkennung:
      zweiter Druck derselben Richtung innerhalb 500 ms gilt als Halten. _Notieren:_
      ob kurzes Tippen (±10 s) und Halten zuverlässig unterschieden werden, Ladezeit der
      Kacheln.
- [ ] **Intro überspringen.** _Tun:_ M7. _Erwartet:_ Button erscheint im Intro, OK
      springt ans Ende. _Notieren:_ Zeitpunkt des Erscheinens.
- [ ] **Nächste Folge.** _Tun:_ Folge bis zum Abspann. _Erwartet:_ Karte mit
      Countdown, automatische nächste Folge (Einstellung an), nach 3 Folgen ohne Eingabe
      „Schaust du noch?“. _Notieren:_ Timing, Bildschirmschoner während des Countdowns.
- [ ] **Stoppmeldung beim Verlassen der App.** _Tun:_ während der Wiedergabe Home-Taste,
      dann App über die Taskleiste schließen; zweiter Durchlauf: Fernseher während der
      Wiedergabe ausschalten. _Erwartet:_ Jellyfin-Dashboard zeigt die Sitzung als
      beendet, Fortschritt gespeichert (Stoppmeldung per `keepalive`-Fetch bei
      `pagehide`). _Notieren:_ gespeicherte Position, ob die Sitzung im Dashboard
      hängen bleibt.

- [ ] **Qualität im Player.** _Tun:_ M1 direkt abspielen, Panel → Qualität →
      „1080p · 10 Mbit/s“, danach „720p · 4 Mbit/s“, zurück auf „Automatisch“.
      _Erwartet:_ jeder Wechsel startet den Stream an derselben Stelle neu
      (Transkodierung bzw. wieder Direktwiedergabe); Statistik zeigt
      „Bitrate-Grenze … (im Player gewählt)“; die Wahl gilt nur für diese Wiedergabe.
      Lehnt der Server die Qualität ab, erscheint „Der Server lässt diese Qualität nicht
      zu.“ und die vorherige Qualität läuft weiter. _Notieren:_ Dauer OK → Bild je
      Wechsel (im Browser-Test gegen den Demo-Server: Transkodierung 720p ca. 12–17 s,
      zurück auf Direktwiedergabe ca. 1,5 s), Bildaussetzer, ob das Panel stehen bleibt.
- [ ] **Nachpuffern bei 4K.** _Tun:_ Einstellungen → Erweitert → Nachpuffern auf 30 s,
      M1 per WLAN abspielen (gern weit vom Router), Statistik an.
      _Erwartet:_ nach einem echten Hänger hält der Player an und zeigt
      „Puffern … x / 30 s“, bis 30 s vorgeladen sind; kommen 15 s lang weder Daten noch
      Fortschritt, geht es früher weiter (spätestens nach 60 s). Bleibt der Puffer in zwei
      Pausen am selben Wert (±1,5 s) stehen, gilt er für diesen Titel als Obergrenze
      (Konsole: `buffer cap of … assumed`). Meldet der TV gar keinen Pufferstand, endet die
      erste Pause nach 2 s und die Statistik zeigt „Pufferstand nicht verfügbar“.
      _Notieren:_ tatsächliche
      Puffer-Obergrenze des TVs bei 4K-HEVC (Statistik „Puffer“; Media-Element und
      hls.js mit 60 s / 150 MB), ob `progress`-Events auch im Pausezustand kommen (die
      Anzeige zählt sonst nur halbsekündlich über `buffered` hoch), Dauer der Pause.

## 8. Lebenszyklus und System

- [ ] **Sichtbarkeit.** _Tun:_ im Player Home-Taste, nach 30 s Cleanfin wieder öffnen.
      _Erwartet:_ Wiedergabe pausiert beim Verlassen (`visibilitychange`/`hidden`),
      Fortschritt gemeldet; beim Zurückkehren (`webOSRelaunch`) wieder sichtbar. Titelmusik blendet beim Verlassen aus. _Notieren:_ ob Ton im
      Hintergrund weiterläuft.
- [ ] **Bildschirmschoner.** _Tun:_ Wiedergabe 15 min ohne Eingabe; Pause 15 min;
      Startseite 15 min. _Erwartet:_ kein Schoner während der Vollbildwiedergabe;
      in Pause und im Menü erscheint er nach der Systemzeit (OLED-Schutz, gewollt).
      _Notieren:_ Zeiten, ob der Schoner die Wiedergabe unterbricht.
- [ ] **Neustart der App.** _Tun:_ Einstellungen → Erweitert → Codecs ändern → „Jetzt
      neu starten“ (`window.location.reload()`). _Erwartet:_ App lädt neu (wie beim
      Kaltstart „Wer schaut?“), neue Codec-Einstellung gilt (Gerät & App). _Notieren:_
      ob der Reload von
      `file://` funktioniert oder die App schließt/leer bleibt.
- [ ] **Beenden.** _Tun:_ Zurück auf der Startseite → Beenden. _Erwartet:_ App schließt
      (`window.close()`). _Notieren:_ ob sie im Hintergrund weiterläuft.

## 9. Einstellungen und Titelmusik

- [ ] **Alle Seiten durchgehen.** Sprache live umschalten, Untertitelstil mit
      Vorschau, Bewegung reduzieren. _Notieren:_ fehlerhafte Texte, Abschneidungen.
- [ ] **Gerät & App.** _Erwartet:_ Codecs und HDR wie in
      [packages/platform/README.md](../packages/platform/README.md) (Tabelle webOS 6).
      _Notieren:_ angezeigte Liste (Foto).
- [ ] **Titelmusik.** _Tun:_ Einstellung an, M8-Detailseite öffnen. _Erwartet:_ startet
      nach 1,5 s leise (Autoplay ohne Nutzergeste muss auf webOS erlaubt sein), blendet
      beim Verlassen aus, bricht beim Player-Start sofort ab. _Notieren:_ ob Autoplay
      blockiert wird (Konsole: `NotAllowedError`).
- [ ] **Navigationstöne: Klassisch und Ton-Labor (zuerst).** Bisherige Befunde am
      A1: nur der Stand von Commit `883ff75` war hörbar (Töne und beide Testtöne); alle
      späteren Stände blieben stumm, obwohl der Browser „spielt“ meldete. Deshalb gilt
      jetzt: _Automatisch_ = _Klassisch_ auf dem TV – genau die Ton-Engine von
      `883ff75` (10 vorgeladene Audio-Elemente, Dauer-Wachhaltesignal, im Player nur
      pausiert, kein AudioContext, solange niemand den WebAudio-Testton drückt). Das
      Ton-Labor spielt einen Testton in zehn einzelnen Varianten, damit ein Durchgang
      die Ursache eingrenzt. _Tun:_
  1. „Töne abspielen über“ auf _Automatisch_ lassen (= _Klassisch_), Lautstärke
     _Laut_. Auf der Startseite navigieren (Bewegen, Rand, OK, Zurück). Dann
     Einstellungen → Erweitert, Zeile „Tonausgabe“ fokussieren und den Text links
     fotografieren. _Erwartet:_ Töne hörbar; „Aktiv: Klassisch (automatisch
     gewählt)“, „AudioContext: keiner“, „Klassisch: 4 von 4 Tönen geladen“,
     „Wachhalte-Signal spielt“. _Notieren:_ ob die Navigationstöne hörbar sind (TV-
     Lautsprecher und Soundbar), Foto der Zeile.
  2. Einstellungen → Erweitert → Abschnitt „Navigationstöne“ → „Ton-Labor“ öffnen.
     Solange es offen ist, sind die Navigationstöne aus (die Engine ist abgebaut, jeder
     AudioContext geschlossen). Die Knöpfe **1 bis 10 der Reihe nach** mit OK drücken,
     nach jedem etwa 2 s warten. Jeder spielt 1 s einen deutlich hörbaren, ansteigenden
     Ton (440 → 660 Hz, etwa −10 dBFS); vor jedem Knopf wird der Ausgangszustand
     wiederhergestellt:
     1 · Einfach (Blob) – `new Audio(Blob-URL).play()`;
     2 · data:-URI – dasselbe mit `data:`-URI;
     3 · Im Dokument – wie 1, Element in die Seite eingehängt;
     4 · createElement + load() – `src` setzen, explizit `load()`, dann `play()`;
     5 · Nach Freigabe-Zyklus – wie 1, Element lädt erst, gibt die Quelle frei
     (`src` entfernt, `load()`) und bekommt sie neu;
     6 · Bei angehaltenem AudioContext – wie 1, während ein angehaltener Kontext
     existiert;
     7 · Bei laufendem AudioContext – wie 1, während ein laufender Kontext existiert;
     8 · WebAudio allein – der Ton über WebAudio, kein Audio-Element;
     9 · WebAudio + spielendes Audio-Element – wie 8, während ein Audio-Element (das
     Wachhaltesignal) spielt;
     10 · Mit 10 weiteren geladenen Elementen – wie 1, daneben zehn geladene Elemente
     wie in der Engine.
     Unter jedem Knopf steht, was der Browser meldet (wartet / spielt / beendet /
     Fehler: Name, bei 6–9 der Zustand des AudioContext). _Notieren (bitte vollständig
     zurückmelden):_ **welche Nummern hörbar waren**; Foto der Liste nach Knopf 10;
     bei stummen Nummern, was darunter steht. Danach mit Zurück das Labor verlassen:
     die gewählte Engine kommt zurück – kurz navigieren und notieren, ob die Töne
     wieder hörbar sind.
  3. Einen Film starten: Bild und Ton müssen normal anlaufen (Klassisch pausiert seine
     Elemente im Player nur). 30 s laufen lassen, mit Zurück verlassen und sofort
     wieder navigieren. _Notieren:_ ob der Film normal startet (Bild, Ton, Startzeit),
     ob die Navigationstöne danach wieder hörbar sind.

  Bleibt mit _Klassisch_ alles still: einmal _Audio-Element_ und einmal _WebAudio_
  wählen, navigieren, Zeile „Tonausgabe“ fotografieren, zurück auf _Automatisch_.

- [ ] **Navigationstöne: Klang und Latenz.** _Tun:_ mit dem Weg, der in der Prüfung oben
      hörbar war: auf der Startseite mit dem Steuerkreuz durch eine Reihe gehen, am
      Reihenanfang weiter nach links drücken, OK auf einer Kachel, Zurück. _Erwartet:_
      kurzer weicher Tick (etwa 55 ms) beim Bewegen, etwas vollerer Doppelton bei OK,
      tieferer fallender Ton bei Zurück, gedämpftes „Tock“ am Rand; Ton und Fokus
      wirken gleichzeitig, kein Knacksen. Die Ausgabe bleibt außerhalb des Players
      dauerhaft wach (unhörbares Signal bei etwa −90 dBFS), daher auch nach einer
      Minute Pause kein verschluckter erster Ton. _Notieren:_ spürbare Verzögerung je
      Weg (Audio-Element ist vermutlich etwas träger), Knackser, zu laut/zu leise je
      Stufe (Spitzenpegel: Leise −18, Mittel −12, Laut −6 dBFS).
- [ ] **Navigationstöne: Taste gehalten.** _Tun:_ Steuerkreuz in einer langen Reihe
      oder in den Einstellungen gedrückt halten. _Erwartet:_ gleichmäßiges, leiseres
      Ticken (höchstens etwa alle 70 ms), am Ende genau ein „Tock". _Notieren:_ ob
      Töne ausfallen, sich stauen oder hinterherlaufen.
- [ ] **Navigationstöne: Lautsprecher und eARC.** _Tun:_ einmal über die
      TV-Lautsprecher, einmal über eine Soundbar/AVR per (e)ARC, dort mit
      Audioausgabe „PCM" und mit „Passthrough/Auto" (Erweitert → Passthrough an).
      Lautstärke-Stufen Leise/Mittel/Laut durchprobieren (die Wahl spielt eine Probe).
      _Erwartet:_ überall hörbar, aber leiser als Filmton; bei Passthrough keine
      Aussetzer oder Umschaltgeräusche der Soundbar (der Ton ist Stereo-PCM, 48 kHz).
      Das Wachhalte-Signal darf nicht hörbar sein (Soundbar laut stellen, Ohr an den
      Lautsprecher: kein Rauschen, das beim Öffnen des Players verschwindet).
      _Notieren:_ Ausgabe-Einstellung des TVs, ob die Soundbar beim ersten Ton
      umschaltet/klickt oder den Anfang verschluckt, ob ein Rauschen hörbar ist.
- [ ] **Navigationstöne: still im Player und mit Zeiger.** _Tun:_ Film starten,
      OSD/Panel mit dem Steuerkreuz bedienen, mit Zurück verlassen; danach mit der
      Magic Remote zeigen und klicken. _Erwartet:_ im Player und beim Verlassen kein
      Ton, Filmton (auch Passthrough/Dolby) ungestört; Zeigen und Klicken sind still.
      Nach „Navigationstöne: Aus" ist auch das Steuerkreuz still.
- [ ] **Navigationstöne blockieren kein Video (wichtig).** Auf webOS kann jedes
      geladene Audio-/Video-Element eine der wenigen Medien-Pipelines des TVs belegen.
      _Klassisch_ (Standard auf dem TV) pausiert seine 11 Elemente beim Öffnen des
      Players und im Hintergrund nur, wie bei `883ff75` – sie behalten ihre Quelle.
      _Audio-Element_ gibt dagegen alle Elemente vollständig frei (Quelle entfernt) und
      lädt beim Verlassen alle wieder. _Tun:_ _Automatisch_, Navigationstöne an, eine
      Minute auf Start- und Detailseiten navigieren (alle Töne auslösen, auch Rand und
      Zurück). Dann
  1. einen Film starten: Bild und Ton müssen normal anlaufen (Startzeit wie ohne
     Töne, kein schwarzes Bild, kein stummer Film, keine Fehlermeldung), 30 s laufen
     lassen, mit Zurück verlassen und sofort weiter navigieren: Töne nach spätestens
     etwa einer Sekunde wieder da;
  2. auf einer Detailseite den Trailer starten: ebenso;
  3. Titelmusik an, M8-Detailseite öffnen, navigieren, dann den Film von dort
     starten: Musik bricht ab, Film läuft normal an;
  4. App mit der Home-Taste verlassen und wieder öffnen: Töne wieder da;
  5. Gegenprobe: Zeile „Tonausgabe“ ablesen, einen Film starten, zurück, sofort
     wieder ablesen: wieder „Klassisch: 4 von 4 Tönen geladen“, „Wachhalte-Signal
     spielt“, kein „Stumm: …“, App „im Vordergrund“.

  _Notieren:_ ob Film, Trailer oder Musik verzögert, stumm oder gar nicht starten
  (mit und ohne vorheriges Navigieren vergleichen); ob die Töne nach Player oder
  Home-Taste zurückkommen; Foto der Zeile „Tonausgabe“ danach; Konsolenfehler mit
  `MediaError`. Falls ein Start hängt: „Navigationstöne: Aus“, App neu starten,
  wiederholen – startet es dann, liegt es an den Tönen.

- [ ] **Navigationstöne und Titelmusik.** _Tun:_ Titelmusik an, M8-Detailseite öffnen,
      während die Musik läuft mit dem Steuerkreuz navigieren (Weg _Klassisch_,
      _Audio-Element_ und _WebAudio_). _Erwartet:_ Musik läuft ungestört weiter, Töne liegen darüber.
      _Notieren:_ ob die Musik stockt, abbricht oder leiser wird (auf webOS spielen hier
      mehrere `<audio>`-Elemente gleichzeitig – das ist nur am Gerät prüfbar).

## 10. Ergebnis

Für jede Abweichung festhalten: Punkt, Erwartung, Beobachtung, Wiedergabe-Info-Foto,
Konsolenauszug, Firmware-Version. Überschriften der Abschnitte als Gliederung des
Testberichts verwenden.
