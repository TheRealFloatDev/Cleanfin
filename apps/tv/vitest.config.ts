import { readFileSync } from 'node:fs';
import solid from 'vite-plugin-solid';
import { defineProject } from 'vitest/config';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

export default defineProject({
  plugins: [solid()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  test: {
    name: 'tv',
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test-setup.ts'],
  },
});
