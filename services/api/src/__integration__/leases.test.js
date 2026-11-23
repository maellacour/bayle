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
