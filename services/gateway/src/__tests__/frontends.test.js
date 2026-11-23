import { startBackend, startBackends, startGateway } from './helpers.js';
import request from 'supertest';

let backends;
let landlord;
let tenant;
let gateway;

beforeAll(async () => {
  backends = await startBackends();
  landlord = await startBackend('landlord');
  tenant = await startBackend('tenant');
  gateway = await startGateway({
    ...backends.config,
    PRODUCTION: true,
    EXPOSE_FRONTENDS: true,
    LANDLORD_BASE_PATH: '/landlord',
    LANDLORD_FRONTEND_URL: landlord.url,
    TENANT_BASE_PATH: '/tenant',
    TENANT_FRONTEND_URL: tenant.url
  });
});

afterAll(() =>
  Promise.all([backends.close(), landlord.close(), tenant.close()])
);

describe('frontends', () => {
  // the frontends are built with these base paths: they receive them
  it.each([
    ['/landlord/fr-FR/dashboard', 'landlord'],
    ['/tenant/en/signin', 'tenant']
  ])('%s reaches the %s frontend', async (path, backend) => {
    const res = await request(gateway).get(path);

    expect(res.body).toMatchObject({ backend, path });
  });

  it('includes them in the health check', async () => {
    const res = await request(gateway).get('/health');

    expect(res.status).toBe(200);
  });
});
