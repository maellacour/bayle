// Integration tests: the api routes against a real MongoDB, started in a
// throwaway container (docker required). Run with `yarn test:integration`.
export default {
  testEnvironment: 'node',
  testMatch: ['<rootDir>/src/__integration__/**/*.test.js'],
  globalSetup: '<rootDir>/src/__integration__/globalsetup.js',
  globalTeardown: '<rootDir>/src/__integration__/globalteardown.js',
  // the unit tests' mocks (winston, ...): the real modules run here
  modulePathIgnorePatterns: ['<rootDir>/src/__mocks__/'],
  // the first run pulls the image
  testTimeout: 30000
};
