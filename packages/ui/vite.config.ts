import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';

// Preview gallery: `pnpm --filter @cleanfin/ui dev`, then open /preview/.
export default defineConfig({
  plugins: [solid()],
  server: {
    host: true,
    port: 5180,
  },
  build: {
    target: 'chrome79',
    cssTarget: 'chrome79',
    outDir: 'dist/preview',
    rolldownOptions: {
      input: 'preview/index.html',
    },
  },
});
