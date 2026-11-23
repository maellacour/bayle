/*
 * For a detailed explanation regarding each configuration property, visit:
 * https://jestjs.io/docs/configuration
 */

export default {
  // Indicates whether the coverage information should be collected while executing the test
  collectCoverage: true,

  coverageReporters: ['text', 'json-summary', 'lcov'],

  // the project's floor (see CLAUDE.md): the run fails below it
  coverageThreshold: { global: { statements: 80 } },

  // the service entrypoint boots express and connects to mongo at import
  // time: it is exercised by the e2e stack, not by unit tests
  coveragePathIgnorePatterns: ['/node_modules/', 'dist/index.js'],

  // The tests run against the compiled output (TypeScript sources)
  collectCoverageFrom: ['./dist/**/*.js'],

  // The directory where Jest should output its coverage files
  coverageDirectory: 'coverage',

  // Indicates which provider should be used to instrument code for coverage
  coverageProvider: 'v8'
};
