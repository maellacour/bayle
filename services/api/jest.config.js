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

  // the service entrypoint boots express and connects to mongo/redis at
  // import time: it is exercised by the e2e stack, not by unit tests
  coveragePathIgnorePatterns: [
    '/node_modules/',
    'src/index.js',
    'src/__integration__/'
  ],

  // integration tests need docker: `yarn test:integration`
  testPathIgnorePatterns: ['/node_modules/', '/src/__integration__/'],

  // An array of glob patterns indicating a set of files for which coverage information should be collected
  collectCoverageFrom: ['./src/**/*.js'],

  // The directory where Jest should output its coverage files
  coverageDirectory: 'coverage',

  // Indicates which provider should be used to instrument code for coverage
  coverageProvider: 'v8'
};
