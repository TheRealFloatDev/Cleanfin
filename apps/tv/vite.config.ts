import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import solid from 'vite-plugin-solid';

/** `__APP_VERSION__` (Jellyfin client version) from package.json; vitest.config.ts does the same. */
const appDefines = {
  __APP_VERSION__: JSON.stringify(
    (
      JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
        version: string;
      }
    ).version,
  ),
};

/**
 * webOS loads the app from `file://`. Module scripts and dynamic chunks are
 * unreliable there, so the build emits ONE classic IIFE script. Vite still
 * injects `<script type="module" crossorigin>`; rewrite it to a classic
 * deferred script.
 */
function classicScript(): Plugin {
  return {
    name: 'cleanfin:classic-script',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        return html
          .replace(/<script type="module" crossorigin src=/g, '<script defer src=')
          .replace(/<script type="module" src=/g, '<script defer src=')
          .replace(/ crossorigin(?=[ >])/g, '');
      },
    },
  };
}

/**
 * TV builds: `vite build --mode webos` (`build/webos/`, shipped in the .ipk)
 * and `vite build --mode tizen` (`build/tizen/`, shipped in the .wgt). TVs
 * play HLS in their native pipeline (`hlsFactory` is `null` there), so hls.js
 * is replaced by a stub whose `isSupported()` is false: much less script to
 * parse on a weak SoC. The default build (`dist/`, browser/dev hosting) keeps
 * hls.js.
 *
 * TV builds target Chromium 68 (webOS 5, best effort) instead of 79 and get
 * `scripts/tv-polyfills.js` (globalThis, queueMicrotask, Array#flat/flatMap)
 * prepended; the polyfills do nothing on newer engines.
 */
const TV_OUT_DIRS: Readonly<Partial<Record<string, string>>> = {
  webos: 'build/webos',
  tizen: 'build/tizen',
};

const tvPolyfills = readFileSync(new URL('./scripts/tv-polyfills.js', import.meta.url), 'utf8');

/**
 * Tizen only: Samsung's product API (`webapis.appcommon`, used for the
 * screensaver) is loaded from `$WEBAPIS`, a path that only resolves on the TV.
 * The platform adapter feature-detects `webapis`, so a failed load is harmless.
 */
function tizenWebapis(): Plugin {
  return {
    name: 'cleanfin:tizen-webapis',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        return html.replace(
          '</head>',
          '  <script src="$WEBAPIS/webapis/webapis.js"></script>\n  </head>',
        );
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  const tvOutDir = TV_OUT_DIRS[mode];
  const tv = tvOutDir !== undefined;
  return {
    base: './',
    define: appDefines,
    plugins: [solid(), classicScript(), ...(mode === 'tizen' ? [tizenWebapis()] : [])],
    resolve: {
      alias: tv
        ? [
            {
              find: /^hls\.js\/dist\/hls\.light\.mjs$/,
              replacement: fileURLToPath(new URL('./src/player/hls-stub.ts', import.meta.url)),
            },
          ]
        : [],
    },
    build: {
      outDir: tvOutDir ?? 'dist',
      target: tv ? 'chrome68' : 'chrome79',
      cssTarget: tv ? 'chrome68' : 'chrome79',
      modulePreload: false,
      cssCodeSplit: false,
      assetsInlineLimit: 0,
      sourcemap: true,
      rolldownOptions: {
        output: {
          format: 'iife',
          codeSplitting: false,
          entryFileNames: 'assets/app-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
          ...(tv ? { banner: tvPolyfills } : {}),
        },
      },
    },
    server: {
      host: true,
    },
  };
});
