export default {
  // Indicates whether the coverage information should be collected while executing the test
  collectCoverage: true,

  coverageReporters: ['text', 'json-summary', 'lcov'],

  // the project's floor (see CLAUDE.md): the run fails below it
  coverageThreshold: { global: { statements: 80 } },

  // the entrypoint only reads the environment and starts the service
  coveragePathIgnorePatterns: ['/node_modules/', 'dist/index.js'],

  // The tests run against the compiled output (TypeScript sources)
  collectCoverageFrom: ['./dist/**/*.js'],

  coverageDirectory: 'coverage',

  coverageProvider: 'v8',

  testMatch: ['<rootDir>/src/__tests__/**/*.test.js']
};
