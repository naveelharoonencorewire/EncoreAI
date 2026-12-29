import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      'packages/web/dev-dist/**',
      'packages/web/dist-mobile/**',
      'packages/web/android/**',
      'packages/web/ios/**',
      'packages/api/local/**',
      'packages/shared/src/contracts/distributor-domains.ts',
      'packages/shared/src/contracts/manufacturer-prefixes.ts',
      'packages/shared/src/contracts/seller-domains.ts',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    rules: {
      // the same convention noUnusedParameters already honours, for a stub that has to match an interface
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['packages/api/**/*.ts', 'packages/shared/**/*.ts', 'packages/web/scripts/*.mjs'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['packages/web/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    // the two hook rules only, since the rest of the preset is written for the React Compiler and this app does not use it
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  prettier,
);
