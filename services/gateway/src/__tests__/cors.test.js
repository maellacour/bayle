import { startBackends, startGateway } from './helpers.js';
import request from 'supertest';

let backends;
let gateway;

beforeAll(async () => {
  backends = await startBackends();
  gateway = await startGateway({
    ...backends.config,
    PRODUCTION: true,
    CORS_ENABLED: true,
    APP_DOMAIN: 'mre.example.com'
  });
});

afterAll(() => backends.close());

const preflight = (path, origin) =>
  request(gateway)
    .options(path)
    .set('origin', origin)
    .set('access-control-request-method', 'PATCH')
    .set('access-control-request-headers', 'authorization,organizationid');

describe('CORS', () => {
  it.each([
    'https://mre.example.com',
    'https://landlord.mre.example.com',
    'http://mre.example.com'
  ])('allows the app origin %s, with credentials', async (origin) => {
    const res = await preflight('/api/v2/tenants', origin);

    expect(res.headers['access-control-allow-origin']).toBe(origin);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(res.headers['access-control-allow-headers']).toMatch(
      /organizationId/i
    );
  });

  it('applies to the tenant api too', async () => {
    const res = await preflight(
      '/tenantapi/tenants',
      'https://mre.example.com'
    );

    expect(res.headers['access-control-allow-origin']).toBe(
      'https://mre.example.com'
    );
  });

  // regression: the domain was put in the origin regex unescaped, so each
  // of its dots matched any character: anyone could register a lookalike
  // domain and get credentialed CORS access
  it.each([
    'https://evil.com',
    'https://mre.example.com.evil.com',
    'https://mre-example.com',
    'https://phishing.mrexexample.com'
  ])('refuses the foreign origin %s', async (origin) => {
    const res = await preflight('/api/v2/tenants', origin);

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
