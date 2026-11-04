// Tests the router wiring (compiled output): every endpoint is registered
// on the expected path/method and wrapped with the async error wrapper.
import { jest } from '@jest/globals';

const asyncWrapper = jest.fn((handler) => handler);

jest.unstable_mockModule('@bayle/common', () => ({
  Charges: {},
  Collections: {},
  Deposit: {},
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
  },
  Middlewares: { asyncWrapper },
  ServiceError: class ServiceError extends Error {
    constructor(message, status) {
      super(message);
      this.status = status;
    }
  }
}));

const { Controllers } = await import('../../dist/controllers/index.js');
const routes = (await import('../../dist/routes.js')).default;

describe('tenantapi routes', () => {
  it('exposes the three controllers', () => {
    expect(Object.keys(Controllers).sort()).toEqual([
      'getAllTenants',
      'getOneTenant',
      'getSharedChargeRegularizations'
    ]);
  });

  it('registers every endpoint as GET, wrapped with asyncWrapper', () => {
    expect(asyncWrapper).toHaveBeenCalledTimes(3);

    const registered = routes.stack.map((layer) => ({
      path: layer.route.path,
      methods: layer.route.methods,
      handler: layer.route.stack[0].handle
    }));

    // the asyncWrapper mock is the identity, so the registered handler is
    // the controller itself
    expect(registered).toEqual([
      {
        path: '/tenants',
        methods: { get: true },
        handler: Controllers.getAllTenants
      },
      {
        path: '/tenant/:tenantId',
        methods: { get: true },
        handler: Controllers.getOneTenant
      },
      {
        path: '/tenant/:tenantId/regularizations',
        methods: { get: true },
        handler: Controllers.getSharedChargeRegularizations
      }
    ]);
  });
});
