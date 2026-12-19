import html from 'eslint-plugin-html';
import js from '@eslint/js';
import globals from 'globals';
import { defineConfig, globalIgnores } from 'eslint/config';

const policy = {
  rules: {
    'no-comments': {
      meta: { schema: [] },
      create(context) {
        return {
          Program() {
            for (const token of context.sourceCode.getAllComments()) {
              if (token.type !== 'Shebang') {
                context.report({ loc: token.loc, message: 'Keep explanations in Markdown, not code comments.' });
              }
            }
          }
        };
      }
    }
  }
};

export default defineConfig([
  globalIgnores(['hub/**', 'greenhouse/**', 'tools/preview/out/**', 'tools/vrchat-to-vrm/public/**']),
  js.configs.recommended,
  {
    plugins: { policy },
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' },
    rules: {
      'policy/no-comments': 'error',
      'eqeqeq': ['error', 'always', { null: 'ignore' }],
      'curly': ['error', 'multi-line'],
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-throw-literal': 'error',
      'no-return-assign': ['error', 'always'],
      'no-var': 'error',
      'no-trailing-spaces': 'error',
      'no-unused-expressions': 'error',
      'no-unused-vars': ['error', { args: 'all', argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unreachable-loop': 'error',
      'no-promise-executor-return': 'error',
      'no-unmodified-loop-condition': 'error',
      'no-implicit-coercion': ['error', { allow: ['!!'] }],
      'no-useless-return': 'error',
      'no-useless-rename': 'error',
      'prefer-const': 'error',
      'prefer-promise-reject-errors': 'error',
      'object-shorthand': ['error', 'properties'],
      'semi': ['error', 'always']
    }
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    ignores: ['**/*.integration.mjs'],
    rules: {
      'no-restricted-imports': ['error', 'node:test', 'vitest', 'jest', 'mocha']
    }
  },
  {
    files: ['**/*.mjs'],
    languageOptions: { globals: globals.nodeBuiltin }
  },
  {
    files: ['**/*.js', '**/*.html'],
    plugins: { html },
    languageOptions: { sourceType: 'script', globals: { ...globals.browser, AFRAME: 'readonly', THREE: 'readonly' } }
  },
  {
    files: ['libraries/*/*.js'],
    languageOptions: { globals: { module: 'readonly' } }
  },
  {
    files: ['extension/**/*.js'],
    languageOptions: { globals: { chrome: 'readonly' } }
  },
  {
    files: ['extension/lib/*.js', 'extension/worker.js', 'extension/popup.js'],
    languageOptions: { sourceType: 'module' }
  }
]);
