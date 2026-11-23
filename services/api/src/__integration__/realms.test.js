import { addMember, createLandlord, startApi } from './harness.js';

let api;
let alice;
let bob;

beforeAll(async () => {
  api = await startApi();
  alice = await createLandlord(api.app, 'alice');
  bob = await createLandlord(api.app, 'bob');
});

afterAll(() => api.stop());

const settingsOf = async (landlord) =>
  (await landlord.get(`/realms/${landlord.realmId}`)).body;

describe('organization settings', () => {
  it('lets an administrator update the organization', async () => {
    const realm = await settingsOf(alice);

    const res = await alice.patch(`/realms/${alice.realmId}`, {
      ...realm,
      bankInfo: { name: 'Alice Bank', iban: 'FR7612345678901234567890123' }
    });

    expect(res.status).toBe(200);
    expect((await settingsOf(alice)).bankInfo).toMatchObject({
      name: 'Alice Bank'
    });
  });

  it('never sends the third-party secrets back', async () => {
    const realm = await settingsOf(alice);

    const res = await alice.patch(`/realms/${alice.realmId}`, {
      ...realm,
      thirdParties: {
        mailgun: {
          selected: true,
          apiKey: 'key-secret-mailgun',
          apiKeyUpdated: true,
          domain: 'mg.example.com'
        }
      }
    });

    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain('key-secret-mailgun');
    const stored = await settingsOf(alice);
    expect(stored.thirdParties.mailgun).toMatchObject({
      apiKey: '**********',
      domain: 'mg.example.com'
    });
  });

  it('refuses an update from a member who is not an administrator', async () => {
    const renter = await addMember(api.app, alice, 'carol', 'renter');
    const realm = await settingsOf(alice);

    const res = await renter.patch(`/realms/${alice.realmId}`, {
      ...realm,
      name: 'renamed by a renter'
    });

    expect(res.status).toBe(403);
    expect((await settingsOf(alice)).name).toBe(realm.name);
  });

  it('refuses to update another organization', async () => {
    const realm = await settingsOf(bob);

    // through Bob's organization: Alice is not a member
    const asMember = await alice.patch(
      `/realms/${bob.realmId}`,
      { ...realm, name: 'taken over' },
      bob.realmId
    );
    expect(asMember.status).toBe(404);

    // through her own organization, naming Bob's in the body
    const throughOwn = await alice.patch(`/realms/${bob.realmId}`, {
      ...realm,
      name: 'taken over'
    });
    expect(throughOwn.status).toBe(403);

    expect((await settingsOf(bob)).name).toBe('bob');
  });
});

describe('dashboard', () => {
  it("does not count another organization's data", async () => {
    const property = (
      await alice.post('/properties', { type: 'apartment', name: 'Studio' })
    ).body;
    await alice.post('/tenants', {
      name: 'Tom',
      isCompany: false,
      beginDate: '01/01/2026',
      endDate: '31/12/2026',
      properties: [{ propertyId: property._id, rent: 700, expenses: [] }]
    });

    const aliceDashboard = await alice.get('/dashboard');
    const bobDashboard = await bob.get('/dashboard');

    expect(aliceDashboard.status).toBe(200);
    expect(aliceDashboard.body.overview).toMatchObject({
      propertyCount: 1,
      tenantCount: 1
    });
    // an organization with no property nor tenant has no overview
    expect(bobDashboard.status).toBe(200);
    expect(bobDashboard.body.overview).toBeNull();
  });
});
