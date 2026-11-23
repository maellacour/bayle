export default {
  test: {
    // describe/it/expect without imports, as with Jest
    globals: true,
    environment: 'node',
    // as with Jest: mock calls are kept until a test clears them
    clearMocks: false,
    include: ['src/**/*.test.js', 'scripts/**/*.test.js']
  }
};
