import {
  ACCESS_TOKEN_SECRET,
  API,
  createLandlord,
  startApi
} from './harness.js';
import jwt from 'jsonwebtoken';
import request from 'supertest';

let api;
let alice;
let bob;

beforeAll(async () => {
  api = await startApi();
  alice = await createLandlord(api.app, 'alice');
  bob = await createLandlord(api.app, 'bob');
});

afterAll(() => api.stop());

describe('authentication', () => {
  it('refuses a request without an access token', async () => {
    const res = await request(api.app)
      .get(`${API}/properties`)
      .set('organizationid', alice.realmId);

    expect(res.status).toBe(401);
  });

  it('refuses a token signed with another secret', async () => {
    const forged = jwt.sign({ account: { email: alice.email } }, 'not-it');

    const res = await request(api.app)
      .get(`${API}/properties`)
      .set('authorization', `Bearer ${forged}`)
      .set('organizationid', alice.realmId);

    expect(res.status).toBe(401);
  });
});

describe('tenant sessions', () => {
  // the tenant portal's session token is signed with the same secret as the
  // landlord tokens: the role must keep it out of the landlord api
  it('refuses a tenant session cookie', async () => {
    const sessionToken = jwt.sign(
      { account: { email: 'tenant@example.com', role: 'tenant' } },
      ACCESS_TOKEN_SECRET
    );

    const res = await request(api.app)
      .get(`${API}/tenants`)
      .set('cookie', `sessionToken=${sessionToken}`)
      .set('organizationid', alice.realmId);

    expect(res.status).toBe(403);
  });
});

describe('organization access', () => {
  it('lists only the organizations the user belongs to', async () => {
    const res = await alice.get('/realms');

    expect(res.status).toBe(200);
    expect(res.body.map(({ _id }) => _id)).toEqual([alice.realmId]);
  });

  it('requires an organization', async () => {
    const res = await alice.get('/properties', '');

    expect(res.status).toBe(404);
  });

  it('refuses an organization the user is not a member of', async () => {
    const res = await alice.get('/properties', bob.realmId);

    expect(res.status).toBe(404);
  });

  it("refuses to read another organization's settings", async () => {
    const res = await alice.get(`/realms/${bob.realmId}`);

    expect(res.status).not.toBe(200);
    expect(JSON.stringify(res.body)).not.toContain('bob@example.com');
  });

  it('answers an unknown organization with 404', async () => {
    const res = await alice.get('/properties', '64b7f0c2a1b2c3d4e5f60718');

    expect(res.status).toBe(404);
  });

  it('answers a malformed organization id', async () => {
    const res = await alice.get('/properties', 'not-an-id').timeout(5000);

    expect(res.status).toBe(404);
  });
});
