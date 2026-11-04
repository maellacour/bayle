/* eslint-env node, mocha */
// Test the compiled output (the source is TypeScript with no Jest transform
// configured). The logger is mocked to assert what gets logged; axios is the
// real module: the registered handlers are invoked directly from the
// interceptor managers, no request leaves the process.
import { jest } from '@jest/globals';

const logger = {
  debug: jest.fn(),
  error: jest.fn(),
  info: jest.fn(),
  warn: jest.fn()
};

jest.unstable_mockModule('../../../dist/utils/logger.js', () => ({
  default: logger,
  transports: []
}));

const { default: axios } = await import('axios');
const { default: httpInterceptors } = await import(
  '../../../dist/utils/httpinterceptors.js'
);

httpInterceptors();

// the handlers registered by httpInterceptors are the last ones
const requestHandler = axios.interceptors.request.handlers.at(-1);
const responseHandler = axios.interceptors.response.handlers.at(-1);

beforeEach(() => jest.clearAllMocks());

describe('request interceptor', () => {
  it('logs the method, url and sorted headers, and passes the config on', () => {
    const config = {
      method: 'get',
      url: 'http://api:8200/tenants',
      headers: { organizationid: 'realm-a', authorization: 'Bearer tok' }
    };

    expect(requestHandler.fulfilled(config)).toBe(config);

    expect(logger.info).toHaveBeenCalledWith('GET http://api:8200/tenants');
    expect(logger.debug.mock.calls.map(([line]) => line)).toEqual([
      'Headers:',
      'authorization: "Bearer tok"',
      'organizationid: "realm-a"'
    ]);
  });

  it('stays silent when method, url and headers are missing', () => {
    const config = {};

    expect(requestHandler.fulfilled(config)).toBe(config);

    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.debug).not.toHaveBeenCalled();
  });

  it('logs request errors and propagates the rejection', async () => {
    const error = new Error('request aborted');

    await expect(requestHandler.rejected(error)).rejects.toBe(error);
    expect(logger.error).toHaveBeenCalledWith('request aborted');
  });

  it('logs the raw error when it has no message', async () => {
    await expect(requestHandler.rejected('boom')).rejects.toEqual('boom');
    expect(logger.error).toHaveBeenCalledWith('boom');
  });
});

describe('response interceptor', () => {
  it('logs the method, url and status, and passes the response on', () => {
    const response = {
      config: { method: 'post', url: 'http://emailer:8400/emailer' },
      status: 201
    };

    expect(responseHandler.fulfilled(response)).toBe(response);
    expect(logger.info).toHaveBeenCalledWith(
      'POST http://emailer:8400/emailer 201'
    );
  });

  it('stays silent when the response has no status', () => {
    const response = { config: { method: 'get', url: 'http://api:8200' } };

    expect(responseHandler.fulfilled(response)).toBe(response);
    expect(logger.info).not.toHaveBeenCalled();
  });

  it('logs the failing call when the error carries the response', async () => {
    const error = {
      config: { method: 'get', url: 'http://api:8200/tenants' },
      response: { url: 'http://api:8200/tenants', status: 500 }
    };

    await expect(responseHandler.rejected(error)).rejects.toBe(error);
    expect(logger.error).toHaveBeenCalledWith(
      'GET http://api:8200/tenants 500'
    );
  });

  it('falls back to the error message without a response', async () => {
    const error = new Error('socket hang up');

    await expect(responseHandler.rejected(error)).rejects.toBe(error);
    expect(logger.error).toHaveBeenCalledWith('socket hang up');
  });
});
