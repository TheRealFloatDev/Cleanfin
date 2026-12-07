import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'tizen',
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
