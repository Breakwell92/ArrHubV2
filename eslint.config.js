import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import vue from 'eslint-plugin-vue';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import ts from 'typescript-eslint';
import { packageBoundaries } from './tools/eslint/package-boundaries.js';

export default defineConfig(
  { ignores: ['**/dist/', '**/coverage/', '.agents/', '.claude/'] },
  js.configs.recommended,
  ts.configs.strictTypeChecked,
  vue.configs['flat/recommended'],
  {
    languageOptions: {
      globals: globals.node,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
        extraFileExtensions: ['.vue'],
      },
    },
  },
  {
    files: ['**/*.vue'],
    languageOptions: { globals: globals.browser, parserOptions: { parser: ts.parser } },
  },
  {
    files: ['{apps,packages}/**/*.{ts,vue}'],
    plugins: { arrhub: { rules: { 'package-boundaries': packageBoundaries } } },
    rules: { 'arrhub/package-boundaries': 'error' },
  },
  {
    // Scripts that the browser runs as they are.
    files: ['apps/web/{public,pwa}/**/*.js'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.serviceworker, __FILES__: 'readonly' },
    },
  },
  {
    // Written by the shadcn-vue CLI, and kept as it writes them.
    files: ['apps/web/src/components/ui/**'],
    rules: { 'vue/multi-word-component-names': 'off', 'vue/require-default-prop': 'off' },
  },
  { files: ['**/*.js'], extends: [ts.configs.disableTypeChecked] },
  prettier,
);
