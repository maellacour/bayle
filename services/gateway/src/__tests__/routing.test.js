import { startBackends, startGateway } from './helpers.js';
import request from 'supertest';

let backends;
let gateway;

beforeAll(async () => {
  backends = await startBackends();
  gateway = await startGateway({ ...backends.config, PRODUCTION: false });
});

afterAll(() => backends.close());

const get = (path) => request(gateway).get(path);

describe('routing to the services', () => {
  it.each([
    [
      '/api/v2/authenticator/landlord/signin',
      'authenticator',
      '/landlord/signin'
    ],
    [
      '/api/v2/documents/doc-1',
      'pdfgenerator',
      '/pdfgenerator/documents/doc-1'
    ],
    [
      '/api/v2/templates/tpl-1',
      'pdfgenerator',
      '/pdfgenerator/templates/tpl-1'
    ],
    ['/api/v2/tenants?year=2026', 'api', '/api/v2/tenants?year=2026'],
    ['/tenantapi/tenants', 'tenantapi', '/tenantapi/tenants'],
    ['/api/reset', 'resetservice', '/reset']
  ])('%s reaches the %s at %s', async (path, backend, backendPath) => {
    const res = await get(path);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ backend, path: backendPath });
  });

  // the authenticator rate-limits credential attempts per client IP
  it('forwards the client IP to the authenticator', async () => {
    const res = await get('/api/v2/authenticator/landlord/signin');

    expect(res.body.headers['x-forwarded-for']).toMatch(/127\.0\.0\.1/);
  });

  it('marks the api responses as not cacheable', async () => {
    for (const path of [
      '/api/v2/tenants',
      '/api/v2/authenticator/landlord/refreshtoken',
      '/api/v2/documents/doc-1',
      '/tenantapi/tenants'
    ]) {
      expect((await get(path)).headers['cache-control']).toBe('no-store');
    }
  });

  it('sets the security headers', async () => {
    const res = await get('/api/v2/tenants');

    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
