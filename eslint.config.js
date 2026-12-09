// @ts-check
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import compat from 'eslint-plugin-compat';
import solid from 'eslint-plugin-solid/configs/typescript';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import { defineConfig } from 'eslint/config';

export default defineConfig(
  {
    ignores: [
      '.claude/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      '**/node_modules/**',
      // Native Apple apps (Swift/Xcode), outside the pnpm workspace.
      'apple/**',
    ],
  },

  js.configs.recommended,

  // TypeScript sources of all workspace packages: type-aware rules.
  {
    files: ['packages/*/src/**/*.{ts,tsx}', 'apps/*/src/**/*.{ts,tsx}', 'apps/*/test/**/*.ts'],
    extends: [tseslint.configs.strictTypeChecked, tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },

  // Code that runs on the TV: Chromium 79 API compatibility (browserslist in package.json).
  {
    files: ['packages/*/src/**/*.{ts,tsx}', 'apps/tv/src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    extends: [compat.configs['flat/recommended']],
    languageOptions: {
      globals: globals.browser,
    },
  },

  // Solid components.
  {
    files: ['packages/ui/src/**/*.tsx', 'packages/focus/src/**/*.tsx', 'apps/tv/src/**/*.tsx'],
    ...solid,
  },

  // core is DOM-free (see packages/core/README.md). The WebWorker lib exposes a
  // few worker globals that must not be used either.
  {
    files: ['packages/core/src/**/*.ts'],
    languageOptions: {
      globals: { ...globals.worker },
    },
    rules: {
      'no-restricted-globals': [
        'error',
        ...[
          'self',
          'window',
          'document',
          'navigator',
          'location',
          'localStorage',
          'sessionStorage',
          'indexedDB',
          'caches',
          'postMessage',
          'importScripts',
        ].map((name) => ({
          name,
          message: '@cleanfin/core must not use DOM/worker globals; inject a service instead.',
        })),
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '@cleanfin/platform',
                '@cleanfin/ui',
                '@cleanfin/focus',
                'solid-js',
                'solid-js/*',
              ],
              message: '@cleanfin/core must stay UI- and platform-independent.',
            },
          ],
        },
      ],
    },
  },

  // Node tooling: config files and scripts.
  {
    files: ['*.config.{js,ts}', '**/*.config.{js,ts}', '**/scripts/**/*.mjs'],
    extends: [tseslint.configs.recommended],
    languageOptions: {
      globals: globals.node,
    },
  },

  // Polyfill prelude of the TV bundles: plain ES5 classic script for the TV engines.
  {
    files: ['apps/tv/scripts/tv-polyfills.js'],
    languageOptions: {
      ecmaVersion: 5,
      sourceType: 'script',
      // Promise exists on every TV engine (ES2015); the prelude only uses it.
      globals: { ...globals.browser, Promise: 'readonly' },
    },
  },

  prettier,
);
