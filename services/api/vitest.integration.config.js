// Integration tests: the api routes against a real MongoDB, started in a
// throwaway container (docker required). Run with `yarn test:integration`.
export default {
  test: {
    globals: true,
    environment: 'node',
    include: ['src/__integration__/**/*.test.js'],
    globalSetup: ['src/__integration__/globalsetup.js'],
    // the first run pulls the image
    testTimeout: 30000,
    hookTimeout: 120000
  }
};
