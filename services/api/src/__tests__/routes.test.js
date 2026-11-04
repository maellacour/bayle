/* eslint-env node, mocha */
import express from 'express';
import { jest } from '@jest/globals';
import request from 'supertest';

// Every request must go through the guard chain, in this exact order, before
// reaching a manager. The fakes record their application on req.trace so each
// dispatched handler can report what ran before it.
const GUARDS = ['needAccessToken', 'checkOrganization', 'notRoles'];

const needAccessToken = jest.fn(() => (req, res, next) => {
  req.trace = ['needAccessToken'];
  next();
});
const checkOrganization = jest.fn(() => (req, res, next) => {
  req.trace.push('checkOrganization');
  next();
});
const notRoles = jest.fn(() => (req, res, next) => {
  req.trace.push('notRoles');
  next();
});

jest.unstable_mockModule('@bayle/common', () => ({
  Middlewares: {
    needAccessToken,
    checkOrganization,
    notRoles,
    asyncWrapper: (handler) => (req, res, next) =>
      Promise.resolve(handler(req, res, next)).catch(next)
  },
  Service: {
    getInstance: () => ({
      envConfig: { getValues: () => ({ ACCESS_TOKEN_SECRET: 'access-secret' }) }
    })
  }
}));

// A manager method that reports which handler ran and what guarded it.
const handler = (name) =>
  jest.fn((req, res) => res.json({ handler: name, trace: req.trace }));

const managers = {
  accountingmanager: {
    all: handler('accountingManager.all'),
    csv: {
      incomingTenants: handler('accountingManager.csv.incomingTenants'),
      outgoingTenants: handler('accountingManager.csv.outgoingTenants'),
      settlements: handler('accountingManager.csv.settlements')
    }
  },
  chargeregularizationmanager: {
    all: handler('chargeRegularizationManager.all'),
    one: handler('chargeRegularizationManager.one'),
    add: handler('chargeRegularizationManager.add'),
    update: handler('chargeRegularizationManager.update'),
    remove: handler('chargeRegularizationManager.remove'),
    apply: handler('chargeRegularizationManager.apply'),
    unapply: handler('chargeRegularizationManager.unapply')
  },
  colocationmanager: {
    all: handler('colocationManager.all'),
    one: handler('colocationManager.one'),
    add: handler('colocationManager.add'),
    update: handler('colocationManager.update'),
    remove: handler('colocationManager.remove'),
    regularize: handler('colocationManager.regularize')
  },
  dashboardmanager: { all: handler('dashboardManager.all') },
  emailmanager: { send: handler('emailManager.send') },
  expensemanager: {
    all: handler('expenseManager.all'),
    one: handler('expenseManager.one'),
    add: handler('expenseManager.add'),
    update: handler('expenseManager.update'),
    remove: handler('expenseManager.remove')
  },
  leasemanager: {
    all: handler('leaseManager.all'),
    one: handler('leaseManager.one'),
    add: handler('leaseManager.add'),
    update: handler('leaseManager.update'),
    remove: handler('leaseManager.remove')
  },
  occupantmanager: {
    all: handler('occupantManager.all'),
    one: handler('occupantManager.one'),
    add: handler('occupantManager.add'),
    update: handler('occupantManager.update'),
    remove: handler('occupantManager.remove')
  },
  propertyaccountingmanager: {
    all: handler('propertyAccountingManager.all'),
    csv: { results: handler('propertyAccountingManager.csv.results') }
  },
  propertymanager: {
    all: handler('propertyManager.all'),
    one: handler('propertyManager.one'),
    add: handler('propertyManager.add'),
    update: handler('propertyManager.update'),
    remove: handler('propertyManager.remove')
  },
  realmmanager: {
    all: handler('realmManager.all'),
    one: handler('realmManager.one'),
    add: handler('realmManager.add'),
    update: handler('realmManager.update')
  },
  rentmanager: {
    all: handler('rentManager.all'),
    updateByTerm: handler('rentManager.updateByTerm'),
    rentsOfOccupant: handler('rentManager.rentsOfOccupant'),
    rentOfOccupantByTerm: handler('rentManager.rentOfOccupantByTerm')
  }
};

Object.entries(managers).forEach(([moduleName, moduleExports]) => {
  jest.unstable_mockModule(`../managers/${moduleName}.js`, () => moduleExports);
});

const routes = (await import('../routes.js')).default;

const app = express();
app.use(routes());
// capture errors forwarded by asyncWrapper
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  res.status(500).json({ error: err.message });
});

describe('routes', () => {
  it('reads the access token secret from the service config', () => {
    expect(needAccessToken).toHaveBeenCalledWith('access-secret');
  });

  // [method, path, handler that must be dispatched to]
  const table = [
    ['get', '/api/v2/realms', 'realmManager.all'],
    ['get', '/api/v2/realms/1', 'realmManager.one'],
    ['post', '/api/v2/realms', 'realmManager.add'],
    ['patch', '/api/v2/realms/1', 'realmManager.update'],
    ['get', '/api/v2/dashboard', 'dashboardManager.all'],
    ['get', '/api/v2/leases', 'leaseManager.all'],
    ['get', '/api/v2/leases/1', 'leaseManager.one'],
    ['post', '/api/v2/leases', 'leaseManager.add'],
    ['patch', '/api/v2/leases/1', 'leaseManager.update'],
    ['delete', '/api/v2/leases/1,2', 'leaseManager.remove'],
    ['get', '/api/v2/tenants', 'occupantManager.all'],
    ['get', '/api/v2/tenants/1', 'occupantManager.one'],
    ['post', '/api/v2/tenants', 'occupantManager.add'],
    ['patch', '/api/v2/tenants/1', 'occupantManager.update'],
    ['delete', '/api/v2/tenants/1,2', 'occupantManager.remove'],
    ['patch', '/api/v2/rents/payment/1/2026110100', 'rentManager.updateByTerm'],
    ['get', '/api/v2/rents/tenant/1', 'rentManager.rentsOfOccupant'],
    [
      'get',
      '/api/v2/rents/tenant/1/2026110100',
      'rentManager.rentOfOccupantByTerm'
    ],
    ['get', '/api/v2/rents/2026/11', 'rentManager.all'],
    ['get', '/api/v2/properties', 'propertyManager.all'],
    ['get', '/api/v2/properties/1', 'propertyManager.one'],
    ['post', '/api/v2/properties', 'propertyManager.add'],
    ['patch', '/api/v2/properties/1', 'propertyManager.update'],
    ['delete', '/api/v2/properties/1,2', 'propertyManager.remove'],
    ['get', '/api/v2/expenses', 'expenseManager.all'],
    ['get', '/api/v2/expenses/1', 'expenseManager.one'],
    ['post', '/api/v2/expenses', 'expenseManager.add'],
    ['patch', '/api/v2/expenses/1', 'expenseManager.update'],
    ['delete', '/api/v2/expenses/1,2', 'expenseManager.remove'],
    ['get', '/api/v2/chargeregularizations', 'chargeRegularizationManager.all'],
    [
      'get',
      '/api/v2/chargeregularizations/1',
      'chargeRegularizationManager.one'
    ],
    [
      'post',
      '/api/v2/chargeregularizations',
      'chargeRegularizationManager.add'
    ],
    [
      'patch',
      '/api/v2/chargeregularizations/1',
      'chargeRegularizationManager.update'
    ],
    [
      'delete',
      '/api/v2/chargeregularizations/1,2',
      'chargeRegularizationManager.remove'
    ],
    [
      'post',
      '/api/v2/chargeregularizations/1/apply',
      'chargeRegularizationManager.apply'
    ],
    [
      'post',
      '/api/v2/chargeregularizations/1/unapply',
      'chargeRegularizationManager.unapply'
    ],
    ['get', '/api/v2/colocations', 'colocationManager.all'],
    ['get', '/api/v2/colocations/1', 'colocationManager.one'],
    ['post', '/api/v2/colocations', 'colocationManager.add'],
    ['patch', '/api/v2/colocations/1', 'colocationManager.update'],
    ['delete', '/api/v2/colocations/1,2', 'colocationManager.remove'],
    [
      'post',
      '/api/v2/colocations/1/regularize',
      'colocationManager.regularize'
    ],
    ['get', '/api/v2/accounting/2026', 'accountingManager.all'],
    [
      'get',
      '/api/v2/csv/tenants/incoming/2026',
      'accountingManager.csv.incomingTenants'
    ],
    [
      'get',
      '/api/v2/csv/tenants/outgoing/2026',
      'accountingManager.csv.outgoingTenants'
    ],
    [
      'get',
      '/api/v2/csv/settlements/2026',
      'accountingManager.csv.settlements'
    ],
    [
      'get',
      '/api/v2/csv/properties/2026',
      'propertyAccountingManager.csv.results'
    ],
    ['post', '/api/v2/emails', 'emailManager.send']
  ];

  it.each(table)(
    '%s %s dispatches to %s after the guard chain',
    async (method, path, expectedHandler) => {
      const response = await request(app)[method](path);

      expect(response.status).toBe(200);
      expect(response.body.handler).toBe(expectedHandler);
      expect(response.body.trace).toEqual(GUARDS);
    }
  );

  it('routes the per-property accounting report, not the yearly one, on /accounting/properties', async () => {
    const response = await request(app).get(
      '/api/v2/accounting/properties/2026'
    );

    expect(response.status).toBe(200);
    expect(response.body.handler).toBe('propertyAccountingManager.all');
    expect(response.body.trace).toEqual(GUARDS);
  });

  it('is only mounted under /api/v2', async () => {
    const response = await request(app).get('/realms');
    expect(response.status).toBe(404);
  });

  it('forwards an async manager failure to the error middleware', async () => {
    managers.leasemanager.one.mockRejectedValueOnce(new Error('boom'));

    const response = await request(app).get('/api/v2/leases/1');

    expect(response.status).toBe(500);
    expect(response.body.error).toBe('boom');
  });
});
