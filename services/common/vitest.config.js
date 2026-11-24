export default {
  test: {
    // describe/it/expect without imports, as with Jest
    globals: true,
    environment: 'node',
    // as with Jest: mock calls are kept until a test clears them (Vitest
    // clears them before each test by default)
    clearMocks: false,
    include: ['src/**/*.test.js'],
    exclude: ['src/__integration__/**', 'node_modules/**'],
    coverage: {
      enabled: true,
      provider: 'v8',
      reporter: ['text', 'json-summary', 'lcov'],
      reportsDirectory: 'coverage',
      // the tests run against the compiled output (TypeScript sources)
      include: ['dist/utils/**/*.js'],
      // the service bootstrap and the database clients need running servers
      exclude: [
        'dist/utils/service.js',
        'dist/utils/mongoclient.js',
        'dist/utils/redisclient.js'
      ],
      // the project's floor (see CLAUDE.md): the run fails below it
      thresholds: { statements: 80 }
    }
  }
};
