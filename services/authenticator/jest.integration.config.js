// Integration tests: the authenticator routes against a real MongoDB and
// Redis, started in throwaway containers (docker required). Run with
// `yarn test:integration`.
export default {
  testEnvironment: 'node',
  testMatch: ['<rootDir>/src/__integration__/**/*.test.js'],
  globalSetup: '<rootDir>/src/__integration__/globalsetup.js',
  globalTeardown: '<rootDir>/src/__integration__/globalteardown.js',
  // the first run pulls the images
  testTimeout: 30000
};
