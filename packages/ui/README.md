# @cleanfin/ui

Visual foundation of Cleanfin: design tokens, Chromium-79 layout helpers, the
motion system, artwork loading and presentational views. Everything is laid
out in px on the fixed **1920×1080 stage** (see `apps/tv/src/Stage.tsx`).

Focus-aware components (rows, cards with focus logic, top bar) are built on top
of these views once `@cleanfin/focus` exists. Everything here receives its
state (`focused`, `selected`, `progress` …) as props.

```ts
// once, in the app entry
import '@cleanfin/ui/styles.css';
import { initReducedMotion, PosterCardView, animate } from '@cleanfin/ui';
```

Component CSS is imported by the components themselves (`cf-` prefix, plain
CSS files) and ends up in the single app bundle. `package.json` declares
`"sideEffects": ["**/*.css"]` so these imports are never tree-shaken.

## Preview gallery

```sh
pnpm --filter @cleanfin/ui dev            # http://localhost:5180/preview/
node packages/ui/scripts/screenshots.mjs  # while dev runs: 1920×1080 screenshots
```

Keys: `1` Home mock · `2` Tokens · `3` Views · `4` Motion · `R` toggle reduced
motion · arrows move a demo focus · on Motion: `Enter` shared-element
transition, `Esc` back, `C` crossfade. Add `&clean` to the hash to hide the
hint line. The artwork is generated on canvas (`src/preview/art.ts`).

| Home (hero)                                     | Home (rows)                                   |
| ----------------------------------------------- | --------------------------------------------- |
| ![Home](preview/screenshots/01-home-hero.png)   | ![Rows](preview/screenshots/02-home-rows.png) |
| ![Views](preview/screenshots/03-components.png) | ![Tokens](preview/screenshots/04-tokens.png)  |

## Tokens

CSS custom properties in `src/styles/tokens.css`, the same values as typed
constants in `src/tokens/tokens.ts` (a test keeps them in sync).

| Group       | CSS                                            | TS           | Values                                                                                                                                                                                                                    |
| ----------- | ---------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Colour      | `--cf-color-*`                                 | `color`      | `bg` #000 (OLED) · text primary/secondary/tertiary = white 96/64/42 % · `surface1–3` white 6/12/22 % · `placeholder` #161616 · `hairline` · `fill` #fff · `scrim`. **No accent colour** – colour comes from artwork only. |
| Spacing     | `--cf-space-0…12`                              | `space`      | 0 4 8 12 16 24 32 40 48 64 80 96 128                                                                                                                                                                                      |
| Radius      | `--cf-radius-*`                                | `radius`     | xs 6 · s 8 · m 12 (tiles) · l 16 (buttons, detail poster) · xl 24 (panels) · pill                                                                                                                                         |
| Safe area   | `--cf-safe-area-x/y`                           | `safeArea`   | 90 / 60 (overscan)                                                                                                                                                                                                        |
| Layers      | `--cf-z-*`                                     | `zIndex`     | content 0 · raised 10 · topBar 100 · sheet 200 · modal 300 · transition 400 · toast 500                                                                                                                                   |
| Font        | `--cf-font-family`, `--cf-font-weight-*`       | `fontFamily` | `'LG Smart UI', -apple-system, 'SF Pro Display', 'Segoe UI', Roboto, Inter, …` – no webfont                                                                                                                               |
| Type roles  | `--cf-type-<role>-size/line/weight/tracking`   | `type`       | display 88 · title1 64 · title2 48 · title3 38 · headline 32 · body 28 · callout 26 · caption 24 (nothing below 24)                                                                                                       |
| Tiles       | `--cf-tile-*`                                  | `tile`       | poster 248×372 (2:3) · landscape 380×214 (16:9) · gap 40 · rowTitleGap 20 · rowGap 40 · metaHeight 84                                                                                                                     |
| Focus       | `--cf-focus-scale`, `--cf-focus-control-scale` | `focus`      | tiles 1.06 · buttons/pills 1.04 (both 1 with reduced motion)                                                                                                                                                              |
| Duration    | `--cf-duration-*`                              | `duration`   | instant 100 · focus 200 · fade 250 · screen 350 · shared 450 · hero 500 ms                                                                                                                                                |
| Easing      | `--cf-easing-*`                                | `easing`     | standard `cubic-bezier(0.2,0,0,1)` · spring `cubic-bezier(0.2,1.3,0.4,1)` (≈3 % overshoot) · exit · linear                                                                                                                |
| Shadow/glow | `--cf-shadow-*`                                | `shadow`     | rest · focus (deep) · glow (white rim + soft halo) · control                                                                                                                                                              |

Type utility classes: `.cf-type-display` … `.cf-type-caption`,
`.cf-text-primary|secondary|tertiary`.

With the 90 px inset a poster row shows 6 tiles plus 41 % of the 7th, a
landscape row 4 tiles plus 39 % of the 5th – the cut-off tile signals "more".

## Motion rules

1. **Only `transform` and `opacity` animate.** Never width/height/top/left,
   colours, shadows or filters. Shadows and glows live on their own layer whose
   opacity is faded. The single exception is the counter-scaled
   `border-radius` on the one overlay clone of a shared-element transition.
2. **Few tokens.** Focus 200 ms with the spring curve; screen changes 350 ms;
   hero crossfades 500 ms; everything else `standard`.
3. **`will-change` only while animating.** `animate()` sets and restores it.
   Tiles have no permanent `will-change` (dozens of layers would exhaust the
   α7's GPU memory); Chromium promotes them during their transition anyway.
4. **No layout shift from focus.** Focus toggles a class; the scaled frame and
   the fading meta area were always reserved.
5. **Reduced motion.** `setReducedMotion(true)` (or `initReducedMotion()`,
   which follows `prefers-reduced-motion` unless the user setting is given)
   sets `<html data-cf-motion="reduced">`: CSS durations shrink, focus scale
   becomes 1, travel is removed, `animate()` keeps only opacity changes and
   short durations.
6. **Chromium 79 WAAPI:** `Animation.finished` is unreliable → `onfinish`/
   `oncancel`; no `composite`; no `commitStyles()` (final values are written
   inline by hand).

## API

### Layout (no flex `gap`, no `aspect-ratio`, no `inset`)

| Export                       | Props / signature                                                                                                                             |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `<Stack>`                    | `gap?: SpaceStep`, `align?`, `justify?`, `class?`, `style?`, `ref?` – column; gap = `margin-top` on every child but the first                 |
| `<Inline>`                   | same + `wrap?: boolean` – row; gap = `margin-left` (with `wrap`: negative container margin, positive child margins, no clipping)              |
| `<AspectBox>`                | `ratio: number`, `width?: number` – fixed px size if `width` is set, else padding-top trick; children in an absolutely positioned content box |
| `aspectHeight(width, ratio)` | rounded height                                                                                                                                |
| CSS utilities                | `.cf-fill` (inset: 0), `.cf-center`, `.cf-safe-x/-y`, `.cf-truncate`, `.cf-clamp-2/3`, `.cf-sr-only`, `.cf-transition-layer`                  |

Children of `Stack`/`Inline` must not set their own leading margin (an inline
`style` margin wins over the gap).

### Motion

| Export                                                                                                                                         | Description                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `animate(el, keyframes, token, options?)` → `MotionHandle`                                                                                     | Keyframes may only contain `transform`/`opacity`. Uses the token's duration/easing (`options.easing`, `duration`, `delay`, `commit = true`, `signal`). The handle is a `Promise<'finished' \| 'cancelled'>` with `cancel(holdCurrent = true)`. Without `element.animate` the end state is applied at once.          |
| `reducedMotion()` / `isReducedMotion()` / `setReducedMotion(on)` / `initReducedMotion(userSetting?)` / `motionDuration(token)`                 | Reduced-motion switch (signal + root attribute).                                                                                                                                                                                                                                                                    |
| `measure(...els)` → `Rect[]`                                                                                                                   | Batched reads.                                                                                                                                                                                                                                                                                                      |
| `toLocalRect(rect, layerRect, scale)`                                                                                                          | Client px → stage px (the stage is CSS-scaled).                                                                                                                                                                                                                                                                     |
| `computeFlip(target, base, mode?)` → `FlipTransform`                                                                                           | translate+scale (origin 0 0) mapping `base` onto `target`; `stretch` or `uniform` (cover, centred).                                                                                                                                                                                                                 |
| `flipToString`, `lerpFlip`, `correctedRadius(r, sx, sy)`, `flipKeyframes(start, end, { fromRadius, toRadius, steps, fromOpacity, toOpacity })` | Building blocks; radius keyframes keep the _visual_ radius correct while scaling.                                                                                                                                                                                                                                   |
| `flip(el, firstRect, options?)`                                                                                                                | In-place FLIP from a previously measured rect to the current layout.                                                                                                                                                                                                                                                |
| `sharedElementTransition({ source, target, layer, direction?, sourceRadius?, targetRadius?, cloneOf?, createClone?, mode?, token?, signal? })` | Clone in an overlay layer (`.cf-transition-layer`, inside the stage) animated from one end to the other; `direction: 'back'` reverses the same pair. Both originals are hidden during the flight and restored afterwards – also on cancel/abort. Pass the artwork box (e.g. `.cf-card__frame`), not the whole card. |
| `new Crossfade(container, { load?, token?, layerClass?, onShown? })`                                                                           | Two image layers; `show(src \| null)` resolves `true` when shown. New images appear only after load + `decode()`; a newer `show()` aborts and discards older loads; the new layer fades in over the opaque old one; running fades finish before the next starts. `dispose()`.                                       |
| `<CrossfadeImage src position? token? load? onShown? class? style?>`                                                                           | Solid wrapper, fills its positioned parent.                                                                                                                                                                                                                                                                         |
| `<Presence when enter? exit? token? exitToken? appear? onEnter? onExit? onExited?>`                                                            | Keeps its single child mounted until the exit animation has finished; toggling back mid-exit re-enters from the current state. Defaults: `PRESENCE_ENTER` (fade + 16 px rise), `PRESENCE_EXIT`.                                                                                                                     |

### Images

| Export                                                                                                                                      | Description                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<Artwork src? blurhash? width height radius? fit? position? alt? priority? preloader? onLoad? onError? class? style? ref?>`                | Immediate placeholder (BlurHash on a ≤32 px canvas, decoded in idle time, cached; neutral `#161616` without a hash), image fades in after load + decode, errors keep the placeholder, loading is aborted on `src` change/unmount. Recently decoded URLs appear without fade. Corners are rounded per layer (no `overflow: hidden` mask).                    |
| `decodeBlurhash(hash, w, h, punch?)`, `decodeBlurhashCached`, `blurhashAverage`, `blurhashComponents`, `isValidBlurhash`, `placeholderSize` | Compact BlurHash decoder (verified against the reference implementation).                                                                                                                                                                                                                                                                                   |
| `new ImagePreloader({ maxConcurrent = 4, cacheSize = 150, createImage? })`, shared `imagePreloader`                                         | `load(src, { signal?, priority? })` → `Promise<void>`; `preload(src)` (low priority); `isDecoded(src)`; `decodedUrls()`; `active`, `pending`. Caps parallel requests, high before low priority, de-duplicates URLs, aborting the last consumer frees the slot (clears `src`), LRU of decoded URLs. Errors: `ImageLoadError`, `AbortError` (`isAbortError`). |

### Views (presentational)

| Export              | Props                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PosterCardView`    | `title`, `subtitle?`, `image?: { src?, blurhash? }`, `focused?`, `watched?`, `width?` (default 248, height 2:3), `meta?: 'focus' \| 'always' \| 'never'`, `priority?`, `ref?`, plus any `div` attributes (events, `data-*`).                                                                                                                                                                                         |
| `LandscapeCardView` | as above + `progress?: 0…1`, `logo?: string`; default 380×214.                                                                                                                                                                                                                                                                                                                                                       |
| `ButtonView`        | `label?`, `icon?: IconComponent`, `variant?: 'primary' \| 'secondary'`, `focused?`, `disabled?`, `ariaLabel?`, `ref?`, div attributes. No label → round icon button. Primary turns solid white with dark text when focused; secondary brightens its glass.                                                                                                                                                           |
| `PillView`          | `label`, `icon?`, `selected?`, `focused?`, `ref?`, div attributes.                                                                                                                                                                                                                                                                                                                                                   |
| `ProgressBar`       | `value` (0…1, clamped), `height?` (6), `label?`, `class?`, `style?` – fill scales via `scaleX`.                                                                                                                                                                                                                                                                                                                      |
| `Badge`             | `variant?: 'outline' \| 'filled' \| 'text'`, children (4K, Dolby Vision, Atmos, FSK 12 …).                                                                                                                                                                                                                                                                                                                           |
| `Skeleton`          | `shape?: 'poster' \| 'landscape' \| 'line'`, `width?`, `height?`, `radius?`, `delay?` – slow opacity pulse, static with reduced motion.                                                                                                                                                                                                                                                                              |
| `Spinner`           | `size?` (48), `label?` – rotating arc.                                                                                                                                                                                                                                                                                                                                                                               |
| `GlassSurface`      | `tone?: 'thin' \| 'regular' \| 'thick'`, `blur?` (real `backdrop-filter`, small static surfaces only), `radius?`, div attributes. Default is a gradient + alpha without blur.                                                                                                                                                                                                                                        |
| Icons               | `IconPlay, IconPause, IconPlus, IconCheck, IconHeart, IconHeartFilled, IconSearch, IconBack, IconChevronLeft/Right/Up/Down, IconSettings, IconUser, IconInfo, IconSubtitles, IconAudio, IconChapters, IconSkipForward, IconSkipBack, IconMore` and the `icons` map. Props: `size?` (32), `title?` (accessible name, otherwise `aria-hidden`), `class?`, `style?`. 24-unit grid, 2-unit round stroke, `currentColor`. |

Focus treatment of tiles: frame `scale(1.06)` with the spring curve; a glow
layer (white inner rim + soft halo), a deep shadow layer and a soft top-left
sheen fade in; title/subtitle fade in below and move down by exactly the
frame's growth. Nothing changes size.

## Forbidden CSS (Chromium 79 / webOS 6)

`pnpm --filter @cleanfin/ui lint:css` (part of the package's `lint` script)
scans every `.css` file in the repository and reports:

| Feature                                                                                                           | Needs        | Use instead                                        |
| ----------------------------------------------------------------------------------------------------------------- | ------------ | -------------------------------------------------- |
| flex `gap`, `row-gap`, `column-gap`                                                                               | Chr 84       | `<Stack>`/`<Inline>`, margins; `grid-gap` for grid |
| `aspect-ratio`                                                                                                    | Chr 88       | `<AspectBox>` / fixed px                           |
| `inset`, `inset-block/inline*`                                                                                    | Chr 87       | top/right/bottom/left, `.cf-fill`                  |
| `margin-/padding-inline`, `-block` shorthands                                                                     | Chr 87       | physical properties                                |
| `:focus-visible`                                                                                                  | Chr 86       | focus class from the focus engine                  |
| `:is()`, `:where()`, selector lists in `:not()`                                                                   | Chr 88       | spelled-out selectors                              |
| `:has()`                                                                                                          | Chr 105      | –                                                  |
| `content-visibility`, `contain-intrinsic-size`                                                                    | Chr 85/83    | own virtualisation                                 |
| `translate`/`rotate`/`scale` properties                                                                           | Chr 104      | `transform`                                        |
| container queries (`@container`, `container*`, `cq*` units)                                                       | Chr 105      | –                                                  |
| `@layer`, `@property`, `@supports selector()`                                                                     | Chr 99/85/83 | –                                                  |
| CSS nesting (`&`)                                                                                                 | Chr 112      | flat selectors                                     |
| `overflow: clip`, `overflow-clip-margin`                                                                          | Chr 90       | `overflow: hidden`                                 |
| `dvh`/`svh`/`lvh`… units                                                                                          | Chr 108      | px on the stage                                    |
| `color-mix()`, `lab()`, `lch()`, `oklab()`, `oklch()`, `hwb()`                                                    | Chr 101+     | rgba                                               |
| `round()`, `mod()`, trig functions …                                                                              | Chr 111+     | `calc`/`min`/`max`/`clamp` (available)             |
| media range syntax `(width >= …)`                                                                                 | Chr 104      | `min-`/`max-`                                      |
| `accent-color`, `scrollbar-gutter`, `text-underline-offset`, `text-decoration-thickness`, unprefixed `appearance` | Chr 84–94    | –                                                  |
| View Transitions                                                                                                  | Chr 111      | FLIP helpers                                       |

Deliberate exceptions: put `/* cf-css-allow */` on the same line.

Further rules not checked automatically: `backdrop-filter` only on small,
static surfaces (`GlassSurface blur`); no big `filter: blur()`; avoid
`overflow: hidden` + `border-radius` on animated layers (mask layers).
