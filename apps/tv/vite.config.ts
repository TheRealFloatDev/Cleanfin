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
 * `vite build --mode webos`: the bundle the webOS package ships, in
 * `build/webos/`. TVs play HLS in their native pipeline (`hlsFactory` is
 * `null` there), so hls.js is replaced by a stub whose `isSupported()` is
 * false: much less script to parse on a weak SoC. The default build
 * (`dist/`, browser/dev hosting) keeps hls.js.
 */
const WEBOS_MODE = 'webos';

export default defineConfig(({ mode }) => ({
  base: './',
  define: appDefines,
  plugins: [solid(), classicScript()],
  resolve: {
    alias:
      mode === WEBOS_MODE
        ? [
            {
              find: /^hls\.js\/dist\/hls\.light\.mjs$/,
              replacement: fileURLToPath(new URL('./src/player/hls-stub.ts', import.meta.url)),
            },
          ]
        : [],
  },
  build: {
    outDir: mode === WEBOS_MODE ? 'build/webos' : 'dist',
    target: 'chrome79',
    cssTarget: 'chrome79',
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
      },
    },
  },
  server: {
    host: true,
  },
}));
