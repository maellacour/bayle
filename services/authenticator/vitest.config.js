export default {
  test: {
    // describe/it/expect without imports, as with Jest
    globals: true,
    environment: 'node',
    // as with Jest: mock calls are kept until a test clears them (Vitest
    // clears them before each test by default)
    clearMocks: false,
    include: ['src/__tests__/**/*.test.js'],
    coverage: {
      enabled: true,
      provider: 'v8',
      reporter: ['text', 'json-summary', 'lcov'],
      reportsDirectory: 'coverage',
      include: ['src/**/*.js'],
      // the entrypoint boots the service; the tests themselves
      exclude: ['src/index.js', 'src/__tests__/**', 'src/__integration__/**'],
      // the project's floor (see CLAUDE.md): the run fails below it
      thresholds: { statements: 80 }
    }
  }
};
