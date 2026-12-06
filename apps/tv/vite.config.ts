import { defineConfig, type Plugin } from 'vite';
import solid from 'vite-plugin-solid';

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

export default defineConfig({
  base: './',
  plugins: [solid(), classicScript()],
  build: {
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
});
