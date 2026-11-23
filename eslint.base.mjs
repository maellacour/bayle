// Shared ESLint configuration (flat config) of the workspaces outside the
// Next.js apps: each workspace's eslint.config.mjs builds on javascript() or
// typescript(). The Next.js apps keep their own .eslintrc until Next 16.
//
// This file is deliberately not named eslint.config.*: ESLint 8, which the
// Next.js apps still run, switches to flat config when it finds one in a
// parent directory.
import { importX } from 'eslint-plugin-import-x';
import globals from 'globals';
import js from '@eslint/js';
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
