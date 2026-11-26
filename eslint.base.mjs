// Shared ESLint configuration (flat config): each workspace's
// eslint.config.mjs builds on javascript(), typescript() or, for the Next.js
// apps, nextjs().
import { importX } from 'eslint-plugin-import-x';
import globals from 'globals';
import js from '@eslint/js';
import nextTypescript from 'eslint-config-next/typescript';
import nextVitals from 'eslint-config-next/core-web-vitals';
import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

const style = {
  'linebreak-style': ['error', 'unix'],
  semi: ['error', 'always'],
  'sort-imports': [
    'error',
    {
      ignoreCase: true,
      ignoreDeclarationSort: false,
      ignoreMemberSort: false,
      memberSyntaxSortOrder: ['none', 'all', 'multiple', 'single'],
      allowSeparatedGroups: false
    }
  ]
};

const ignores = {
  ignores: ['**/dist/', '**/coverage/', '**/node_modules/']
};

// describe/it/expect and the hooks, which Vitest exposes as globals
export const testGlobals = Object.fromEntries(
  [
    'describe',
    'it',
    'test',
    'expect',
    'beforeAll',
    'afterAll',
    'beforeEach',
    'afterEach'
  ].map((name) => [name, 'readonly'])
);

export const testFiles = [
  '**/__tests__/**',
  '**/__integration__/**',
  '**/*.test.js'
];

// env: names of globals sets (globals package), e.g. ['node', 'browser']
const envGlobals = (env) =>
  Object.assign({}, ...env.map((name) => globals[name]));

export function javascript({ env = [] } = {}) {
  return [
    ignores,
    js.configs.recommended,
    importX.flatConfigs.recommended,
    prettier,
    {
      languageOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        globals: { ...globals.es2021, ...envGlobals(env) }
      },
      rules: {
        ...style,
        quotes: ['error', 'single', { avoidEscape: true }],
        // ESLint 9 started reporting unused catch parameters: kept as before
        'no-unused-vars': [
          'error',
          { ignoreRestSiblings: true, caughtErrors: 'none' }
        ]
      }
    },
    {
      files: testFiles,
      languageOptions: { globals: testGlobals }
    }
  ];
}

// The Next.js apps: Next's rules (React, hooks, accessibility, Core Web
// Vitals, and its TypeScript rules for a TypeScript app), as their
// .eslintrc extended next/core-web-vitals and next/typescript.
export function nextjs({ typescript = false } = {}) {
  return [
    {
      ignores: [
        '.next/',
        'out/',
        'coverage/',
        'next-env.d.ts',
        // static files, some generated (__ENV.js at start-up, the pdf.js
        // worker at build): next lint never looked there either
        'public/'
      ]
    },
    ...nextVitals,
    ...(typescript ? nextTypescript : []),
    prettier,
    { rules: style }
  ];
}

// The TypeScript workspaces did not enable the import rules (they only took
// plugin:import/typescript's resolver settings).
export function typescript({ env = [], rules = {} } = {}) {
  return [
    ignores,
    js.configs.recommended,
    ...tseslint.configs.recommended,
    prettier,
    {
      languageOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        globals: { ...globals.es2021, ...globals.node, ...envGlobals(env) }
      },
      rules: {
        ...style,
        quotes: ['error', 'single'],
        'no-unused-vars': 'off',
        '@typescript-eslint/no-unused-vars': 'error',
        ...rules
      }
    },
    {
      files: testFiles,
      languageOptions: { globals: testGlobals }
    }
  ];
}
