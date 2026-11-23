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

// a property and a 12-month lease in the landlord's organization, and the
// body of a tenant renting the property in 2026 for 700 + 50 of charges
async function setUp(landlord) {
  const property = (
    await landlord.post('/properties', {
      type: 'apartment',
      name: `${landlord.email} studio`,
      price: 700
    })
  ).body;
  const lease = (
    await landlord.post('/leases', {
      name: 'One year',
      numberOfTerms: 12,
      timeRange: 'months',
      active: true
    })
  ).body;
  const tenant = {
    name: 'Tom Tenant',
    isCompany: false,
    leaseId: lease._id,
    beginDate: '01/01/2026',
    endDate: '31/12/2026',
    properties: [
      {
        propertyId: property._id,
        rent: 700,
        expenses: [
          {
            title: 'charges',
            amount: 50,
            beginDate: '01/01/2026',
            endDate: '31/12/2026'
          }
        ]
      }
    ]
  };
  return { property, lease, tenant };
}

const pay = (landlord, tenantId, term, amount) =>
  landlord.patch(`/rents/payment/${tenantId}/${term}`, {
    _id: tenantId,
    payments: [{ date: '05/01/2026', amount, type: 'transfer' }]
  });

describe('tenants', () => {
  it('creates a tenant and builds the rents of the lease', async () => {
    const { tenant, property } = await setUp(alice);

    const res = await alice.post('/tenants', tenant);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      name: 'Tom Tenant',
      beginDate: '01/01/2026',
      endDate: '31/12/2026',
      rental: 700,
      expenses: 50,
      total: 750
    });
    // the property is embedded as it was when rented
    expect(res.body.properties[0].property).toMatchObject({
      _id: property._id,
      price: 700
    });
    const { rents } = (await alice.get(`/rents/tenant/${res.body._id}`)).body;
    expect(rents).toHaveLength(12);
    expect(rents[0]).toMatchObject({ term: 2026010100, totalAmount: 750 });
  });

  it('lists, reads, updates and deletes a tenant', async () => {
    const { tenant } = await setUp(alice);
    const { _id } = (await alice.post('/tenants', tenant)).body;

    expect((await alice.get('/tenants')).body.map((t) => t._id)).toContain(_id);
    expect((await alice.get(`/tenants/${_id}`)).body.name).toBe('Tom Tenant');

    // the lease now ends in June: the rents are rebuilt
    const updated = await alice.patch(`/tenants/${_id}`, {
      ...tenant,
      _id,
      endDate: '30/06/2026',
      properties: [{ ...tenant.properties[0], exitDate: '30/06/2026' }]
    });
    expect(updated.status).toBe(200);
    expect(updated.body.endDate).toBe('30/06/2026');
    expect((await alice.get(`/rents/tenant/${_id}`)).body.rents).toHaveLength(
      6
    );

    expect((await alice.delete(`/tenants/${_id}`)).status).toBe(200);
    expect((await alice.get('/tenants')).body.map((t) => t._id)).not.toContain(
      _id
    );
  });

  // regression: an unknown or deleted tenant reached the response builder,
  // which threw a TypeError (500); the landlord app reloading a deleted
  // tenant's page got that 500
  it('answers 404 for a tenant that does not exist', async () => {
    const res = await alice.get('/tenants/64b7f0c2a1b2c3d4e5f6ffff');

    expect(res.status).toBe(404);
  });

  it('requires a name', async () => {
    const { tenant } = await setUp(alice);

    const res = await alice.post('/tenants', { ...tenant, name: '' });

    expect(res.status).toBe(422);
  });

  it('refuses to delete a tenant who has paid rent', async () => {
    const { tenant } = await setUp(alice);
    const { _id } = (await alice.post('/tenants', tenant)).body;
    expect((await pay(alice, _id, 2026010100, 750)).status).toBe(200);

    const res = await alice.delete(`/tenants/${_id}`);

    expect(res.status).toBe(409);
    expect((await alice.get(`/tenants/${_id}`)).body._id).toBe(_id);
  });

  // regression: without rent data (here, no property left) the rents are
  // dropped; the guard meant to refuse that once a rent is paid could never
  // fire, and the payment history was silently erased
  it('refuses to drop the rents of a tenant who has paid rent', async () => {
    const { tenant } = await setUp(alice);
    const { _id } = (await alice.post('/tenants', tenant)).body;
    await pay(alice, _id, 2026010100, 750);

    const res = await alice.patch(`/tenants/${_id}`, {
      ...tenant,
      _id,
      properties: []
    });

    expect(res.status).toBe(409);
    const { rents } = (await alice.get(`/rents/tenant/${_id}`)).body;
    expect(rents[0].payments).toMatchObject([{ amount: 750 }]);
  });

  it('refuses to delete a lease used by a tenant', async () => {
    const { tenant, lease } = await setUp(alice);
    await alice.post('/tenants', tenant);

    const res = await alice.delete(`/leases/${lease._id}`);

    expect(res.status).toBe(422);
    expect((await alice.get(`/leases/${lease._id}`)).status).toBe(200);
  });
});

describe('tenants across organizations', () => {
  let aliceTenant;
  let aliceProperty;
  let aliceLease;

  beforeAll(async () => {
    const { tenant, property, lease } = await setUp(alice);
    aliceProperty = property;
    aliceLease = lease;
    aliceTenant = (await alice.post('/tenants', tenant)).body;
  });

  it("does not list or read another organization's tenants", async () => {
    expect(
      (await bob.get('/tenants')).body.map(({ _id }) => _id)
    ).not.toContain(aliceTenant._id);

    const res = await bob.get(`/tenants/${aliceTenant._id}`);
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain('Tom Tenant');
  });

  it("does not read another organization's rents", async () => {
    const res = await bob.get(`/rents/tenant/${aliceTenant._id}`);

    expect(res.status).not.toBe(200);
    expect(JSON.stringify(res.body)).not.toContain('Tom Tenant');
  });

  it("does not update another organization's tenant", async () => {
    const res = await bob.patch(`/tenants/${aliceTenant._id}`, {
      name: 'taken over'
    });

    expect(res.status).toBe(404);
    expect((await alice.get(`/tenants/${aliceTenant._id}`)).body.name).toBe(
      'Tom Tenant'
    );
  });

  it("does not record a payment on another organization's tenant", async () => {
    await pay(bob, aliceTenant._id, 2026020100, 750);

    const { rents } = (await alice.get(`/rents/tenant/${aliceTenant._id}`))
      .body;
    expect(rents[1].payments).toEqual([]);
  });

  it("does not delete another organization's tenant", async () => {
    const res = await bob.delete(`/tenants/${aliceTenant._id}`);

    expect(res.status).toBe(404);
    expect((await alice.get(`/tenants/${aliceTenant._id}`)).body._id).toBe(
      aliceTenant._id
    );
  });
  // regression: the ids were stored unchecked, and tenants are read with
  // them populated without a realm filter, which returned the other
  // organization's property (name, price, realm) in the response
  it("refuses to rent another organization's property", async () => {
    const res = await bob.post('/tenants', {
      name: 'Intruder',
      isCompany: false,
      properties: [{ propertyId: aliceProperty._id, rent: 1, expenses: [] }]
    });

    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).not.toContain(aliceProperty.name);
    expect(
      (await bob.get('/tenants')).body.map(({ name }) => name)
    ).not.toContain('Intruder');
  });

  it("refuses another organization's lease", async () => {
    const res = await bob.post('/tenants', {
      name: 'Intruder',
      isCompany: false,
      leaseId: aliceLease._id
    });

    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).not.toContain(aliceLease.name);
  });

  it("refuses to add another organization's property to a tenant", async () => {
    const { tenant } = await setUp(bob);
    const bobTenant = (await bob.post('/tenants', tenant)).body;

    const res = await bob.patch(`/tenants/${bobTenant._id}`, {
      ...tenant,
      _id: bobTenant._id,
      properties: [
        ...tenant.properties,
        { propertyId: aliceProperty._id, rent: 1, expenses: [] }
      ]
    });

    expect(res.status).toBe(422);
    const stored = (await bob.get(`/tenants/${bobTenant._id}`)).body;
    expect(stored.properties).toHaveLength(1);
  });
});

describe('tenant references', () => {
  it('keeps accepting a rented property deleted since', async () => {
    const { tenant, property } = await setUp(alice);
    const { _id } = (await alice.post('/tenants', tenant)).body;
    await alice.delete(`/properties/${property._id}`);

    const res = await alice.patch(`/tenants/${_id}`, {
      ...tenant,
      _id,
      name: 'Tom Renamed'
    });

    expect(res.status).toBe(200);
    expect(res.body.name).toBe('Tom Renamed');
  });
});
