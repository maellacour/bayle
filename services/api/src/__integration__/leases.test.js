import { createLandlord, startApi } from './harness.js';

let api;
let alice;
let bob;

beforeAll(async () => {
  api = await startApi();
  alice = await createLandlord(api.app, 'alice');
  bob = await createLandlord(api.app, 'bob');
});

afterAll(() => api.stop());

const residential = {
  name: 'Residential 3 years',
  description: 'unfurnished',
  numberOfTerms: 36,
  timeRange: 'months',
  active: true
};

describe('leases', () => {
  it('creates, lists, reads, updates and deletes a lease', async () => {
    const created = await alice.post('/leases', residential);
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject(residential);
    const id = created.body._id;

    expect((await alice.get('/leases')).body.map(({ _id }) => _id)).toEqual([
      id
    ]);
    expect((await alice.get(`/leases/${id}`)).body.name).toBe(residential.name);

    const updated = await alice.patch(`/leases/${id}`, {
      ...created.body,
      numberOfTerms: 12
    });
    expect(updated.status).toBe(200);
    expect(updated.body.numberOfTerms).toBe(12);

    expect((await alice.delete(`/leases/${id}`)).status).toBe(200);
    expect((await alice.get('/leases')).body).toEqual([]);
  });

  it('requires a name', async () => {
    const res = await alice.post('/leases', { ...residential, name: '' });

    expect(res.status).toBe(422);
  });

  it('answers 404 for an unknown lease', async () => {
    const res = await alice.get('/leases/64b7f0c2a1b2c3d4e5f6ffff');

    expect(res.status).toBe(404);
  });
});

describe('leases across organizations', () => {
  let aliceLease;

  beforeAll(async () => {
    aliceLease = (await alice.post('/leases', residential)).body;
  });

  it("does not list or read another organization's leases", async () => {
    expect((await bob.get('/leases')).body).toEqual([]);
    expect((await bob.get(`/leases/${aliceLease._id}`)).status).toBe(404);
  });

  it("does not update another organization's lease", async () => {
    const res = await bob.patch(`/leases/${aliceLease._id}`, {
      ...aliceLease,
      name: 'taken over'
    });

    expect(res.status).toBe(404);
    expect((await alice.get(`/leases/${aliceLease._id}`)).body.name).toBe(
      residential.name
    );
  });

  it("does not delete another organization's lease", async () => {
    const res = await bob.delete(`/leases/${aliceLease._id}`);

    expect(res.status).toBe(404);
    expect((await alice.get(`/leases/${aliceLease._id}`)).status).toBe(200);
  });

  it('ignores a realmId in the body', async () => {
    await bob.post('/leases', {
      ...residential,
      name: 'planted',
      realmId: alice.realmId
    });

    expect(
      (await alice.get('/leases')).body.map(({ name }) => name)
    ).not.toContain('planted');
  });
});

describe('a lease used by a tenant', () => {
  let lease;

  beforeAll(async () => {
    const property = (
      await alice.post('/properties', { type: 'apartment', name: 'Loft' })
    ).body;
    // no description: the landlord never filled it in
    lease = (
      await alice.post('/leases', {
        name: 'Used lease',
        numberOfTerms: 12,
        timeRange: 'months',
        active: true
      })
    ).body;
    await alice.post('/tenants', {
      name: 'Tina Tenant',
      isCompany: false,
      leaseId: lease._id,
      beginDate: '01/01/2026',
      endDate: '31/12/2026',
      properties: [{ propertyId: property._id, rent: 500, expenses: [] }]
    });
  });

  // regression: tenants store the lease id as a string and the lease _id is
  // an ObjectId, so the lookup never matched and every lease read as unused
  it('is reported as used', async () => {
    const list = (await alice.get('/leases')).body;
    expect(list.find(({ _id }) => _id === lease._id).usedByTenants).toBe(true);

    expect((await alice.get(`/leases/${lease._id}`)).body.usedByTenants).toBe(
      true
    );
  });

  // regression: the update read the stored lease before it was fetched, so
  // any field left out of the request failed with a ReferenceError (500)
  it('can be renamed, but keeps its terms', async () => {
    const res = await alice.patch(`/leases/${lease._id}`, {
      _id: lease._id,
      name: 'Renamed lease',
      numberOfTerms: 24,
      timeRange: 'months',
      active: true
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      name: 'Renamed lease',
      numberOfTerms: 12,
      usedByTenants: true
    });
  });
});
