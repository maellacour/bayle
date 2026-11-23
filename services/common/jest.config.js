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

  // the service bootstrap and the mongo/redis clients hold live
  // connections: they are exercised by the e2e stack, not by unit tests
  coveragePathIgnorePatterns: ['/node_modules/', 'dist/utils/service.js', 'dist/utils/mongoclient.js', 'dist/utils/redisclient.js'],

  // An array of glob patterns indicating a set of files for which coverage information should be collected.
  // The suite runs against the compiled output (dist), like the api tests do.
  collectCoverageFrom: ['./dist/utils/**/*.js'],

  // The directory where Jest should output its coverage files
  coverageDirectory: 'coverage',

  // Indicates which provider should be used to instrument code for coverage
  coverageProvider: 'v8'
};
