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

const studio = {
  type: 'apartment',
  name: 'Studio Montmartre',
  surface: 25,
  price: 700,
  address: { street1: '1 rue Lepic', city: 'Paris', zipCode: '75018' }
};

describe('properties', () => {
  it('creates, lists, reads, updates and deletes a property', async () => {
    const created = await alice.post('/properties', studio);
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({ name: studio.name, price: 700 });
    const id = created.body._id;

    const list = await alice.get('/properties');
    expect(list.body.map(({ _id }) => _id)).toEqual([id]);

    const one = await alice.get(`/properties/${id}`);
    expect(one.body).toMatchObject({ _id: id, name: studio.name });

    const updated = await alice.patch(`/properties/${id}`, {
      ...one.body,
      price: 750
    });
    expect(updated.status).toBe(200);
    expect(updated.body.price).toBe(750);

    const removed = await alice.delete(`/properties/${id}`);
    expect(removed.status).toBe(200);
    expect((await alice.get('/properties')).body).toEqual([]);
  });
});

describe('an unknown property', () => {
  // regression: the missing property reached the response builder, which
  // threw a TypeError (500)
  it('answers 404', async () => {
    const id = '64b7f0c2a1b2c3d4e5f6ffff';

    expect((await alice.get(`/properties/${id}`)).status).toBe(404);
    expect(
      (await alice.patch(`/properties/${id}`, { _id: id, name: 'x' })).status
    ).toBe(404);
  });
});

describe('properties across organizations', () => {
  let aliceProperty;

  beforeAll(async () => {
    aliceProperty = (await alice.post('/properties', studio)).body;
  });

  it("does not list another organization's properties", async () => {
    const res = await bob.get('/properties');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it("does not read another organization's property", async () => {
    const res = await bob.get(`/properties/${aliceProperty._id}`);

    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain(studio.name);
  });

  it("does not update another organization's property", async () => {
    const update = await bob.patch(`/properties/${aliceProperty._id}`, {
      ...aliceProperty,
      name: 'taken over'
    });

    expect(update.status).toBe(404);
    const res = await alice.get(`/properties/${aliceProperty._id}`);
    expect(res.body.name).toBe(studio.name);
  });

  it("does not delete another organization's property", async () => {
    await bob.delete(`/properties/${aliceProperty._id}`);

    const res = await alice.get(`/properties/${aliceProperty._id}`);
    expect(res.body._id).toBe(aliceProperty._id);
  });

  it('ignores a realmId in the body', async () => {
    const res = await bob.post('/properties', {
      ...studio,
      name: 'planted',
      realmId: alice.realmId
    });

    expect(res.status).toBe(200);
    const aliceNames = (await alice.get('/properties')).body.map(
      ({ name }) => name
    );
    expect(aliceNames).not.toContain('planted');
    expect((await bob.get('/properties')).body.map(({ name }) => name)).toEqual(
      ['planted']
    );
  });
});
