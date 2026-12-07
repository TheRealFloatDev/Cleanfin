# @cleanfin/ui

Visual foundation of Cleanfin: design tokens, Chromium-79 layout helpers, the
motion system, artwork loading and presentational views. Everything is laid
out in px on the fixed **1920×1080 stage** (see `apps/tv/src/Stage.tsx`).

Two layers:

- **Views** (`PosterCardView`, `ButtonView` …) are presentational and receive
  their state (`focused`, `selected`, `progress` …) as props.
- **Focusable components** (`PosterCard`, `Rail`, `RailList`, `Grid`, `TopBar`,
  `Sheet`, `OnScreenKeyboard` …) register with `@cleanfin/focus` and must be
  rendered inside its `FocusProvider`. Focus styling is pure CSS on
  `[data-focused]` (set by the engine); the DOM never changes on focus.

All components are data-agnostic: no Jellyfin types, items are generic `T`.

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
node packages/ui/scripts/screenshots.mjs  # while dev runs: 1920×1080 JPEG screenshots
```

Keys: `1` Home mock · `2` Tokens · `3` Views · `4` Motion · `5` App (the
interactive demo) · `R` toggle reduced motion · arrows move a demo focus · on
Motion: `Enter` shared-element transition, `Esc` back, `C` crossfade. Add
`&clean` to the hash to hide the hint line. The artwork is generated on canvas
(`src/preview/art.ts`).

**App demo** (`#app`, `src/preview/demo/`) – real focus engine, keyboard and
mouse: TopBar (Home · Movies · Shows · Search · Profile, chosen with OK), hero
backdrop + info following the focused tile (debounced), 10 rails of 60–120
cards, a 2000-item library grid with paged loading (120 per page, 700 ms
latency), search with the on-screen keyboard (physical typing works too),
context sheet on long OK (hold Enter), profile sheet, exit dialog on Back at
the root, toasts. `Enter` = OK, `Esc`/`Backspace` = Back. Hash options:
`&tab=movies|series|search`.

| Home (hero)                                     | Home (rows)                                   |
| ----------------------------------------------- | --------------------------------------------- |
| ![Home](preview/screenshots/01-home-hero.jpg)   | ![Rows](preview/screenshots/02-home-rows.jpg) |
| ![Views](preview/screenshots/03-components.jpg) | ![Tokens](preview/screenshots/04-tokens.jpg)  |

| App: home                                              | App: rows (hero follows focus)                     |
| ------------------------------------------------------ | -------------------------------------------------- |
| ![App](preview/screenshots/06-app-home.jpg)            | ![Rows](preview/screenshots/07-app-rows.jpg)       |
| ![Sheet](preview/screenshots/08-app-context-sheet.jpg) | ![Grid](preview/screenshots/09-app-grid.jpg)       |
| ![Keyboard](preview/screenshots/10-app-keyboard.jpg)   | ![Pointer](preview/screenshots/11-app-pointer.jpg) |
| ![Profile](preview/screenshots/12-app-profile.jpg)     |                                                    |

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

Behaviour timings (TS only, `timing`): `settle` 300 ms (debounce of the
focused-item report → hero), `toast` 3200 ms, `deleteRepeat` 80 ms (held ⌫),
`holdDelay` 500 ms (pointer hold before the ⌫ repeat).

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
| `PillView`          | `label`, `icon?`, `image?` (round avatar), `iconOnly?`, `selected?`, `focused?`, `ref?`, div attributes.                                                                                                                                                                                                                                                                                                             |
| `ProgressBar`       | `value` (0…1, clamped), `height?` (6), `label?`, `class?`, `style?` – fill scales via `scaleX`.                                                                                                                                                                                                                                                                                                                      |
| `Badge`             | `variant?: 'outline' \| 'filled' \| 'text'`, children (4K, Dolby Vision, Atmos, FSK 12 …).                                                                                                                                                                                                                                                                                                                           |
| `Skeleton`          | `shape?: 'poster' \| 'landscape' \| 'line'`, `width?`, `height?`, `radius?`, `delay?` – slow opacity pulse, static with reduced motion.                                                                                                                                                                                                                                                                              |
| `Spinner`           | `size?` (48), `label?` – rotating arc.                                                                                                                                                                                                                                                                                                                                                                               |
| `GlassSurface`      | `tone?: 'thin' \| 'regular' \| 'thick'`, `blur?` (real `backdrop-filter`, small static surfaces only), `radius?`, div attributes. Default is a gradient + alpha without blur.                                                                                                                                                                                                                                        |
| Icons               | `IconPlay, IconPause, IconPlus, IconCheck, IconHeart, IconHeartFilled, IconSearch, IconBack, IconChevronLeft/Right/Up/Down, IconSettings, IconUser, IconInfo, IconSubtitles, IconAudio, IconChapters, IconSkipForward, IconSkipBack, IconMore` and the `icons` map. Props: `size?` (32), `title?` (accessible name, otherwise `aria-hidden`), `class?`, `style?`. 24-unit grid, 2-unit round stroke, `currentColor`. |
| Logo                | `LogoMark`: the Cleanfin fin, flat, `currentColor` (in-app form of `assets/brand/mark-mono-white.svg`). Props: `size?` (height, 48; minimum 16), `title?` (default "Cleanfin", `null` = decorative), `class?`, `style?`. No relief in-app; keep ¼ of the height clear around it (`assets/brand/BRAND.md`).                                                                                                           |

Focus treatment of tiles: frame `scale(1.06)` with the spring curve; a glow
layer (white inner rim + soft halo), a deep shadow layer and a soft top-left
sheen fade in; title/subtitle fade in below and move down by exactly the
frame's growth. Nothing changes size.

### Focusable components

Render inside `FocusProvider` from `@cleanfin/focus`. OK / long OK bubble: a
card without its own `onSelect` hands the event to the collection's
`onSelect(item, index, element)`.

#### Cards, buttons

| Export               | Props                                                                                                                                                                                                                                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `<PosterCard>`       | `index?` (required inside `Rail`/`Grid`), `id?`, `title`, `subtitle?`, `image?`, `blurhash?`, `watched?`, `loading?` (skeleton, stays focusable, `aria-busy`), `disabled?`, `width?`, `meta?`, `priority?`, `onSelect?(info)`, `onLongSelect?(info)`, `onFocus?(reason)`, `artRef?`. `info = { index, element, art }` (`art` = shared-element source). |
| `<LandscapeCard>`    | same + `progress?`, `logo?`.                                                                                                                                                                                                                                                                                                                           |
| `cardArtElement(el)` | the artwork frame inside a card root.                                                                                                                                                                                                                                                                                                                  |
| `<Button>`           | `label`, `icon?`, `variant?: 'primary' \| 'secondary'`, `id?`, `disabled?`, `onSelect?`, `onLongSelect?`, `onFocus?`.                                                                                                                                                                                                                                  |
| `<IconButton>`       | `icon`, `label` (accessible name), `variant?`, same events.                                                                                                                                                                                                                                                                                            |
| `<Pill>`             | `label`, `icon?`, `image?` (round avatar), `art?` (render function, e.g. an avatar with initials), `iconOnly?`, `selected?`, same events.                                                                                                                                                                                                              |
| `<Swatch>`           | small round choice: `label` (accessible name), `background?`, `image?`, `outlined?`, `selected?` (check mark), `size?` (64), `onSelect?`.                                                                                                                                                                                                              |
| `<ButtonRow>`        | horizontal focus group: `gap?` (space step, default 4 = 16 px), `preferred?`, `rememberLast?` (true), `align?`.                                                                                                                                                                                                                                        |

```tsx
<ButtonRow>
  <Button id="play" label="Abspielen" icon={IconPlay} onSelect={play} />
  <Button label="Meine Liste" icon={IconPlus} variant="secondary" onSelect={add} />
  <IconButton icon={IconInfo} label="Details" onSelect={details} />
</ButtonRow>
```

#### Collections (virtualized, constant DOM size)

| Export                                     | Props                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<Rail<T>>`                                | `items: T[] \| undefined`, `renderItem(item: Accessor<T>, index: Accessor<number>)`, `title?`, `kind?: 'poster' \| 'landscape'`, `itemWidth?`, `itemHeight?`, `gap?` (40), `inset?` (90), `viewportWidth?` (1920), `anchor?` (0 = focused tile at the inset), `buffer?` (3), `loading?` + `skeletonCount?`, `imageUrl?(item, i)` + `preloadAhead?` (6), `initialIndex?`, `arrows?` (true), `id?`, `onItemFocus?(item, i, reason)`, `onSelect?(item, i, el)`, `onLongSelect?(item, i, el)`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `railHeight(kind, hasTitle?, itemHeight?)` | total height of a rail (title + tile + meta area).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `<RailList>`                               | `sections: { key, height, render }[]`, `anchor?` (480: y of the focused section; section 0 stays at 0), `viewportHeight?` (1080), `overscan?` (400 px), `fadeAbove?` (true), `onFocusChange?(focus)`, `onFocusSettled?(focus)` (debounced by `settleMs?` = `timing.settle` 300 ms; moving away and back reports nothing), `onAtTopChange?(atTop)`, `id?`. `focus = { sectionIndex, sectionKey, item, itemIndex }`. Rails inside remember their index and scroll offset per section key while unmounted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `railSectionHeight(kind, hasTitle?)`       | rail height + row gap, for `sections[].height`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `<Grid<T>>`                                | `items: (T \| undefined)[]` (loaded so far), `count?` (total; unloaded indices render as focusable skeletons), `renderItem(item: Accessor<T \| undefined>, index)`, `columns?` (default: what fits, centred), `itemWidth?`, `itemHeight?`, `gapX?` (40), `gapY?` (24), `viewportWidth?`, `viewportHeight?`, `paddingTop?`, `anchor?`, `buffer?` (2 rows), `onEndReached?` (once per loaded length), `endThreshold?` (3 rows), `initialIndex?`, `onAtTopChange?`, `id?`, `onItemFocus?`, `onSelect?`, `onLongSelect?`, `inset?` (left edge of column 0 instead of centring), `onWindowChange?({ first, last })` (rendered index window: drive position-based paging with it), `imageUrl?(item, index)` + `preloadRows?` (1: artwork of the rows ahead is preloaded while moving), `apiRef?(api)` → `GridApi { scrollToTop(index?), focusedIndex() }` (`scrollToTop` focuses the same column in row 0 and scrolls up; `false` when already there – the hook for Back). Focus stays on its index while a page arrives. |

How the collections behave (tvOS):

- Only visible items plus a buffer are mounted, in a fixed pool of slots that
  are recycled (`<Index>`); moving by one item re-assigns one slot. Scrolling
  is a `translate3d` transition on one track element.
- `navigation` focus scrolls to the anchor (animated). Held keys retarget the
  running transition instead of stacking animations; when moves come faster
  than the motion token, the transition turns linear at about 1.6× the key
  interval, and the render window grows by the distance the track still lags
  behind.
- `pointer` focus (Magic Remote / mouse hover) never scrolls. Arrows appear at
  the rail edges in pointer mode and page by a screenful; the horizontal wheel
  steps one tile, the vertical wheel moves between rows.
- `restore` focus (back from a sheet, re-entering a row) jumps without
  animation, and only if the item is not fully visible.
- The focus engine gets **logical rects** (index × pitch from one cached origin
  read), never measured element rects: no layout reads per key press.

```tsx
<RailList
  anchor={470}
  onAtTopChange={setTopBarVisible}
  onFocusSettled={(f) => setHero(f.item as Movie | undefined)}
  sections={rails.map((r) => ({
    key: r.id,
    height: railSectionHeight('poster'),
    render: () => (
      <Rail
        title={r.title}
        items={r.items}
        imageUrl={(m) => m.poster}
        onSelect={(m, _i, el) => openDetail(m, el)}
        onLongSelect={(m) => openMenu(m)}
        renderItem={(m, i) => <PosterCard index={i()} title={m().name} image={m().poster} />}
      />
    ),
  }))}
/>

<Grid
  items={loaded()}
  count={total()}
  onEndReached={loadNextPage}
  renderItem={(m, i) => (
    <PosterCard index={i()} loading={!m()} title={m()?.name ?? ''} image={m()?.poster} />
  )}
/>
```

The pure geometry is exported as `virtual` (`anchoredOffset`, `maxOffset`,
`renderWindow`, `slotIndex`, `gridIndexWindow`, `sectionWindow` …), the scroll
driver as `createAxisScroller`, the debounce as `createSettler(ms, fn, equals?)`.

#### Navigation and overlays

| Export                           | Props                                                                                                                                                                                                                                                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `<TopBar>`                       | `items: { key, label, icon?, image?, iconOnly? }[]`, `active?`, `onSelect(key)` – **only on OK**, moving across entries loads nothing, `visible?` (true; hidden = slid up + faded, not focusable), `blur?` (true), `id?`. Entering from below lands on the active entry.                                                 |
| `<Sheet>`                        | `open`, `onClose`, `title?`, `subtitle?`, `placement?: 'center' \| 'right'`, `width?`, `mount?` (Portal target, default `body`; pass the stage), `onClosed?`, `id?`, children. `FocusScope` trap; Back closes; focus returns at once to exactly the element that had it on open; scrim and panel animate via `Presence`. |
| `<Dialog>`                       | `open`, `title`, `message?`, `actions: { label, onSelect, icon?, preferred? }[]`, `onClose`, `mount?`, `id?`.                                                                                                                                                                                                            |
| `<MenuList>` / `<MenuItem>`      | `MenuList`: `preferred?` (index), `checkColumn?`, `maxRows?` (long lists scroll inside a clip box of that many rows with edge fades; wheel moves focus; `MENU_ROW_PITCH`, `menuScrollFirst()` exported). `MenuItem`: `label`, `detail?`, `icon?`, `checked?` (check mark), `disabled?`, `onSelect?`, `onFocus?`, `id?`.  |
| `createToaster(ms?)` / `<Toast>` | `toaster.show(text, icon?)`, `hide()`, `current()`; `<Toast message={toaster.current()} />` (bottom centre, fades).                                                                                                                                                                                                      |
| `<EmptyState>` / `<ErrorState>`  | `icon?`, `title`, `message?`, `action?: { label, onSelect, icon? }` (focusable); `ErrorState` adds `detail?`.                                                                                                                                                                                                            |

```tsx
<Sheet open={menuFor() !== null} onClose={() => setMenuFor(null)} title={menuFor()?.name}>
  <MenuList>
    <MenuItem label="Abspielen" icon={IconPlay} onSelect={play} />
    <MenuItem label="Gesehen" checked={watched()} onSelect={toggleWatched} />
  </MenuList>
</Sheet>
```

#### Hero

| Export           | Props                                                                                                                                                                                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<HeroBackdrop>` | `src`, `position?`, `kenBurns?` (true; off with reduced motion), `kenBurnsPaused?` (freeze the zoom in place, e.g. while browsing rows), `scrim?: 'home' \| 'detail' \| 'none'`, `onShown?`. Full-screen crossfade (new image only after load + decode, stale loads dropped).               |
| `<HeroInfo>`     | `title`, `logo?` (title text if missing/broken), `meta?: string[]` (joined with ·), `badges?: (string \| { label, variant })[]`, `overview?` (clamped to `lines?` = 3 or 2), `contentKey?` (a change cross-fades: out 160 ms → swap once the logo is loaded, max 350 ms → in), `children?`. |

#### Keyboard and text input

| Export                                                                            | Props                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<OnScreenKeyboard>`                                                              | `value`, `onInput(value)`, `layout?: 'de' \| 'en' \| 'url'`, `onDone?`, `maxLength?`, `physicalKeyboard?` (true), `initialShift?`, `id?`. Shift (ß stays ß), mode key letters ↔ digits/symbols, space, ⌫ (OK deletes one; long OK or holding the pointer repeats every 80 ms until release), ✓ done. `url` starts with digits and `. : / -`, `http://`, `https://`, `:8096`. |
| `<TextField>`                                                                     | `value`, `placeholder?`, `masked?` (•••), `label?`, `active?`, `width?` (720). Display only – there is never a native `<input>` (it would open the webOS system keyboard); long text keeps its end in view.                                                                                                                                                                  |
| `KEYBOARD_LAYOUTS`, `physicalKeyEdit(e)`, `deleteLast`, `appendText`, `shiftChar` | building blocks.                                                                                                                                                                                                                                                                                                                                                             |

Physical keyboards: while focus is inside the on-screen keyboard, printable
keys, Space and Backspace are taken by a capture listener on `window` before
the focus engine (which maps Backspace to Back and Space to play/pause);
arrows, Enter and Escape still navigate.

```tsx
<TextField label="Suche" value={query()} placeholder="Filme, Serien, Personen" active />
<OnScreenKeyboard value={query()} onInput={setQuery} onDone={search} />
```

#### QR code

| Export                                                            | Props / notes                                                                                                                                                                                                                                               |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<QrCode>`                                                        | `value`, `size?` (300, largest edge in px), `label?`, `class?`, `testId?`. Black modules on a white rounded tile, 4-module quiet zone inside the tile, one SVG path; the edge snaps down to whole pixels per module.                                        |
| `encodeQr(text, { mask? })`, `qrPath`, `qrTileSize(value, size?)` | Self-contained encoder (ISO/IEC 18004): UTF-8 byte mode, error correction M, versions 1–40, mask chosen by the standard penalty rules; throws `QrCapacityError` beyond 2331 bytes. Matrices are checked against node-qrcode reference vectors in the tests. |

### Performance notes

Measured in headless Chromium (software compositing) on the App demo while
holding a key: rAF frame deltas in ms, CDP CPU throttling.

| Scenario                     | 1× p50 / p95 | 4× p50 / p95 | 6× p50 / p95 | DOM nodes                    |
| ---------------------------- | ------------ | ------------ | ------------ | ---------------------------- |
| Hold → in a 72-tile rail     | 16.7 / 50    | 16.7 / 50    | 33 / 83      | 706, constant                |
| Hold ↓ through the home list | 16.7 / 133   | 16.7 / 100   | 33 / 150     | 1065–1437 (mounted sections) |
| Hold ↓ in the 2000-item grid | 16.7 / 33    | 33 / 50      | 33 / 100     | ≤ 681, constant pool         |

Most of the remaining cost is raster/compositing of large artwork layers in
the software compositor, not script. The full-screen Ken Burns zoom was the
biggest single cost (rail p95 50 → 33 ms at 1× without it), hence
`kenBurnsPaused`: avoid continuously animated full-screen layers while the
user scrolls.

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
