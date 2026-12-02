// Integration tests: the authenticator routes against a real MongoDB and
// Redis, started in throwaway containers (docker required). Run with
// `yarn test:integration`.
export default {
  test: {
    globals: true,
    environment: 'node',
    include: ['src/__integration__/**/*.test.js'],
    globalSetup: ['src/__integration__/globalsetup.js'],
    // the first run pulls the images
    testTimeout: 30000,
    hookTimeout: 120000
  }
};
