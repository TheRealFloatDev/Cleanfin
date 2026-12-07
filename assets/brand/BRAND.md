# Cleanfin – Logo

Mark: **fin**. A dorsal fin made of one straight line (the base) and two circular arcs,
constructed on a 512 grid (16 × 32 units).

    Base          (120, 400) → (392, 400)
    Leading edge  arc r = 304 up to the tip (352, 112)
    Trailing edge arc r = 344, curved inwards, back to (392, 400)
    Path: M120 400 A304 304 0 0 1 352 112 A344 344 0 0 0 392 400 Z

The mark occupies 272 × 288 units and is centred horizontally and vertically in the icon (about 56 % of the tile height).

## Files

| File | Contents |
|---|---|
| `icon.svg` | App icon, square, full-bleed: dark tile + mark with relief |
| `icon-mono.svg` | App icon, single colour: black, flat white mark |
| `mark.svg` | Mark only, with relief, transparent |
| `mark-mono-white.svg` / `mark-mono-black.svg` | Mark only, flat, transparent |
| `wordmark.svg` | Mark + logotype, white on transparent |
| `wordmark-mono-black.svg` | Mark + logotype, black on transparent (light backgrounds) |
| `png/icon-80.png`, `png/icon-130.png` | Icon with tile, 80 and 130 px (not for webOS, see below) |
| `png/icon-512.png` | Tizen / general use |
| `png/splash-1920x1080.png` | Splash image: mark 300 px high, centred on #000 |

The icons are deliberately square and full-bleed. webOS, Tizen and browsers round the corners themselves where needed.

**webOS:** `icon.png` and `largeIcon.png` in the package have **no** tile of their own, only the mark on a
transparent background (flat, silver gradient, without drop shadow and relief, about 62 % of the height, optically
centred). The launcher places the icon on a larger rounded tile and fills it with `iconColor` from
`apps/webos/appinfo.json`: **`#161617`** (webOS lightens it on focus). A tile inside the PNG would show up as a
square within a square. That is why `png/icon-80.png` and `png/icon-130.png` are not used for webOS;
`apps/webos/scripts/render-icons.mjs` renders both icons from the path.
The wordmark is deliberately flat: at README and UI sizes the relief looks muddy.

## Clear space

- **Mark / icon content:** at least ¼ of the mark height free on all sides (72 of 288 units).
  The icon has 112 units at the top and 104 at the sides, more than required. Do not scale the mark up.
- **Wordmark:** at least the height of the capital "C" free on all sides.

## Minimum sizes

| Element | Minimum |
|---|---|
| App icon | 48 × 48 px (tested down to 80 px at TV viewing distance) |
| Mark alone (flat) | 16 px high (favicon; use the flat mono version) |
| Mark with relief | 40 px high; below that use the flat version |
| Wordmark | 20 px total height or 110 px width |

## Colours

| Use | Value |
|---|---|
| Tile, gradient top → bottom | `#2A2A2D` → `#0B0B0C` |
| Mark, silver gradient top → bottom | `#FFFFFF` (0 %) → `#E4E4E7` (55 %) → `#B4B4BA` (100 %) |
| Inner highlight edge (top) | `#FFFFFF`, 90 % opacity, 6/512 stroke, offset 4/512 down |
| Inner shadow edge (bottom) | `#000000`, 18 % opacity, 6/512 stroke, offset 4/512 up |
| Drop shadow | `#000000`, 60 % opacity, blur 10/512, offset 10/512 down |
| Splash background | `#000000` |
| Single colour | `#FFFFFF` on dark, `#000000` on light |

## Typeface

Inter SemiBold (600), tracking −2 %, converted to outlines; nothing needs to be installed.
Inter is licensed under the SIL Open Font License 1.1 (rsms.me/inter).

## Don't

Do not recolour, rotate, mirror or distort the mark, do not add an outline, and do not use
the relief version on light backgrounds (use the mono version there).
Cleanfin is an unofficial client and does not use any Jellyfin trademarks.
