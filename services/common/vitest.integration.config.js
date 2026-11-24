// Integration tests: the models' hooks against a real MongoDB, started in a
// throwaway container (docker required). Run with `yarn test:integration`
// after a build: like the unit tests, they load the compiled output.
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
