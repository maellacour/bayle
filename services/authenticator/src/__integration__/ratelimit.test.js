import { startAuthenticator, uniqueEmail } from './harness.js';
import request from 'supertest';

let auth;

beforeAll(async () => {
  auth = await startAuthenticator();
});

afterAll(() => auth.stop());

// one limiter across the credential endpoints: 100 requests per 15 minutes
// and per client IP (from X-Forwarded-For, set by the gateway)
describe('credential endpoints rate limit', () => {
  const attempt = (ip) =>
    request(auth.app)
      .post('/landlord/signin')
      .set('x-forwarded-for', ip)
      .send({ email: uniqueEmail('guess'), password: 'Wr0ngPassword' });

  it('stops a client after 100 attempts, not the others', async () => {
    for (let i = 0; i < 100; i++) {
      expect((await attempt('203.0.113.7')).status).toBe(401);
    }

    expect((await attempt('203.0.113.7')).status).toBe(429);
    // the limit is shared with the other credential endpoints
    const otp = await request(auth.app)
      .post('/tenant/signin')
      .set('x-forwarded-for', '203.0.113.7')
      .send({ email: uniqueEmail('tenant') });
    expect(otp.status).toBe(429);

    expect((await attempt('198.51.100.9')).status).toBe(401);
  });
});
