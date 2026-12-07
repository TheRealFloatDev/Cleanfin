# Cleanfin – Logo

Zeichen: **Flosse**. Eine Rückenflosse aus einer Geraden (Basis) und zwei Kreisbögen,
konstruiert auf einem 512er-Raster (16 × 32 Einheiten).

    Basis      (120, 400) → (392, 400)
    Vorderkante Bogen r = 304 bis zur Spitze (352, 112)
    Hinterkante Bogen r = 344, nach innen gewölbt, zurück zu (392, 400)
    Pfad: M120 400 A304 304 0 0 1 352 112 A344 344 0 0 0 392 400 Z

Zeichenfläche 272 × 288 Einheiten, im Icon horizontal und vertikal mittig (rund 56 % der Kachelhöhe).

## Dateien

| Datei | Inhalt |
|---|---|
| `icon.svg` | App-Icon, quadratisch, randlos: dunkle Kachel + Zeichen mit Relief |
| `icon-mono.svg` | App-Icon einfarbig: Schwarz, Zeichen flach weiß |
| `mark.svg` | nur Zeichen mit Relief, transparent |
| `mark-mono-white.svg` / `mark-mono-black.svg` | nur Zeichen, flach, transparent |
| `wordmark.svg` | Zeichen + Schriftzug, weiß auf transparent |
| `wordmark-mono-black.svg` | Zeichen + Schriftzug, schwarz auf transparent (helle Hintergründe) |
| `png/icon-80.png`, `png/icon-130.png` | Icon mit Kachel, 80 und 130 px (nicht für webOS, siehe unten) |
| `png/icon-512.png` | Tizen / allgemein |
| `png/splash-1920x1080.png` | Startbild: Zeichen 300 px hoch, mittig auf #000 |

Die Icons sind bewusst randlos quadratisch. Die Ecken runden webOS, Tizen und der Browser bei Bedarf selbst ab.

**webOS:** `icon.png` und `largeIcon.png` im Paket haben **keine** eigene Kachel, sondern nur das Zeichen
auf transparentem Grund (flach, Silberverlauf, ohne Schlagschatten und Relief, rund 62 % der Höhe, optisch
mittig). Der Launcher setzt das Icon mittig auf eine größere, abgerundete Kachel und füllt sie mit `iconColor`
aus `apps/webos/appinfo.json`: **`#161617`** (im Fokus hellt webOS sie auf). Eine Kachel im PNG wäre dort als
Quadrat im Quadrat zu sehen. `png/icon-80.png` und `png/icon-130.png` werden deshalb für webOS nicht verwendet;
`apps/webos/scripts/render-icons.mjs` rendert beide Icons aus dem Pfad.
Die Wortmarke ist absichtlich flach: Bei README- und UI-Größen wirkt das Relief eher matschig.

## Schutzzone

- **Zeichen / Icon-Inhalt:** ringsum mindestens ¼ der Zeichenhöhe frei (72 von 288 Einheiten).
  Im Icon sind es 112 Einheiten oben bzw. 104 seitlich, also mehr als nötig. Das Zeichen nicht größer skalieren.
- **Wortmarke:** ringsum mindestens die Höhe des Großbuchstabens „C“ frei.

## Mindestgrößen

| Element | Minimum |
|---|---|
| App-Icon | 48 × 48 px (getestet bis 80 px aus TV-Abstand) |
| Zeichen allein (flach) | 16 px Höhe (Favicon, flache Mono-Version verwenden) |
| Zeichen mit Relief | 40 px Höhe; darunter die flache Version verwenden |
| Wortmarke | 20 px Gesamthöhe bzw. 110 px Breite |

## Farben

| Verwendung | Wert |
|---|---|
| Kachel, Verlauf oben → unten | `#2A2A2D` → `#0B0B0C` |
| Zeichen, Silberverlauf oben → unten | `#FFFFFF` (0 %) → `#E4E4E7` (55 %) → `#B4B4BA` (100 %) |
| Lichtkante innen (oben) | `#FFFFFF`, 90 % Deckkraft, 6/512 Strich, 4/512 nach unten versetzt |
| Schattenkante innen (unten) | `#000000`, 18 % Deckkraft, 6/512 Strich, 4/512 nach oben versetzt |
| Schlagschatten | `#000000`, 60 % Deckkraft, Weichzeichner 10/512, Versatz 10/512 nach unten |
| Startbild-Hintergrund | `#000000` |
| Einfarbig | `#FFFFFF` auf Dunkel, `#000000` auf Hell |

## Schrift

Inter SemiBold (600), Laufweite −2 %, in Pfade umgewandelt; es muss nichts installiert werden.
Inter steht unter der SIL Open Font License 1.1 (rsms.me/inter).

## Nicht tun

Das Zeichen nicht einfärben, drehen, spiegeln oder verzerren, keine Kontur hinzufügen,
das Relief nicht auf hellen Hintergründen verwenden (dort die Mono-Version nehmen).
Cleanfin ist ein inoffizieller Client und verwendet keine Jellyfin-Markenzeichen.
