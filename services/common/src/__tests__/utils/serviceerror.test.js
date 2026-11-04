/* eslint-env node, mocha */
// Test the compiled output (the source is TypeScript with no Jest transform
// configured).
const { default: ServiceError } = await import(
  '../../../dist/utils/serviceerror.js'
);

describe('ServiceError', () => {
  it('carries a message and a status code', () => {
    const error = new ServiceError('tenant not found', 404);

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toEqual('tenant not found');
    expect(error.statusCode).toEqual(404);
    expect(error.cause).toBeUndefined();
  });

  it('wraps an existing error, keeping it as the cause', () => {
    const cause = new Error('connection refused');
    const error = new ServiceError(cause, 500);

    expect(error.message).toEqual('connection refused');
    expect(error.statusCode).toEqual(500);
    expect(error.cause).toBe(cause);
  });
});
