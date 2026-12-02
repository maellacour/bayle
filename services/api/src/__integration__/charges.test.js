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

const year2026 = { beginDate: '01/01/2026', endDate: '31/12/2026' };

// a property and a tenant renting it in 2026 for `rent` + `charges` a month
async function rentOut(
  landlord,
  { name = 'Tom', rent = 700, charges = 50 } = {}
) {
  const property = (
    await landlord.post('/properties', { type: 'apartment', name: 'Studio' })
  ).body;
  const tenant = (
    await landlord.post('/tenants', {
      name,
      isCompany: false,
      ...year2026,
      properties: [
        {
          propertyId: property._id,
          rent,
          expenses: [
            {
              title: 'charges',
              amount: charges,
              beginDate: year2026.beginDate,
              endDate: year2026.endDate
            }
          ]
        }
      ]
    })
  ).body;
  return { property, tenant };
}

const DECEMBER = 2026120100;

const decemberOf = async (landlord, tenantId) =>
  (await landlord.get(`/rents/tenant/${tenantId}`)).body.rents.find(
    ({ term }) => term === DECEMBER
  );

// 12 * 50 of provisions called against 720 of recoverable charges: the
// tenant owes 120
const yearlyCharges = (tenantId) => ({
  tenantId,
  periodStart: '2026-01-01',
  periodEnd: '2026-12-31',
  lines: [
    { label: 'water', amount: 500, recoverable: true },
    { label: 'heating', amount: 220, recoverable: true },
    { label: 'roof repair', amount: 1000, recoverable: false }
  ]
});

describe('expenses', () => {
  it('creates, lists, updates and deletes an expense', async () => {
    const { property } = await rentOut(alice);

    const created = await alice.post('/expenses', {
      propertyId: property._id,
      category: 'works',
      amount: 120,
      date: '2026-03-01',
      description: 'tap'
    });
    expect(created.status).toBe(200);
    const id = created.body._id;

    const listed = await alice.get(`/expenses?propertyId=${property._id}`);
    expect(listed.body.map(({ _id }) => _id)).toEqual([id]);

    const updated = await alice.patch(`/expenses/${id}`, {
      _id: id,
      amount: 150
    });
    expect(updated.body).toMatchObject({ amount: 150, category: 'works' });

    expect((await alice.delete(`/expenses/${id}`)).status).toBe(200);
    expect((await alice.get(`/expenses/${id}`)).status).toBe(404);
  });

  it("does not expose or change another organization's expenses", async () => {
    const { property } = await rentOut(alice);
    const { _id } = (
      await alice.post('/expenses', {
        propertyId: property._id,
        category: 'works',
        amount: 120,
        date: '2026-03-01'
      })
    ).body;

    expect((await bob.get('/expenses')).body).toEqual([]);
    expect((await bob.get(`/expenses/${_id}`)).status).toBe(404);
    expect(
      (await bob.patch(`/expenses/${_id}`, { _id, amount: 1 })).status
    ).toBe(404);
    await bob.delete(`/expenses/${_id}`);
    expect((await alice.get(`/expenses/${_id}`)).body.amount).toBe(120);
  });
});

describe('charge regularizations', () => {
  it('computes the balance between provisions and actual charges', async () => {
    const { tenant } = await rentOut(alice);

    const res = await alice.post(
      '/chargeregularizations',
      yearlyCharges(tenant._id)
    );

    expect(res.status).toBe(200);
    expect(res.body.computed).toEqual({
      provisionsCalled: 600,
      recoverableTotal: 720,
      balance: -120
    });
  });

  it('posts the balance onto a term, once, and can take it back', async () => {
    const { tenant } = await rentOut(alice);
    const { _id } = (
      await alice.post('/chargeregularizations', yearlyCharges(tenant._id))
    ).body;
    const before = (await decemberOf(alice, tenant._id)).totalAmount;

    const applied = await alice.post(`/chargeregularizations/${_id}/apply`, {
      term: DECEMBER
    });
    expect(applied.status).toBe(200);
    expect((await decemberOf(alice, tenant._id)).totalAmount).toBe(
      before + 120
    );

    const again = await alice.post(`/chargeregularizations/${_id}/apply`, {
      term: DECEMBER
    });
    expect(again.status).toBe(409);

    const unapplied = await alice.post(
      `/chargeregularizations/${_id}/unapply`,
      {}
    );
    expect(unapplied.status).toBe(200);
    expect((await decemberOf(alice, tenant._id)).totalAmount).toBe(before);
  });

  it("does not expose or apply another organization's regularization", async () => {
    const { tenant } = await rentOut(alice);
    const { _id } = (
      await alice.post('/chargeregularizations', yearlyCharges(tenant._id))
    ).body;

    expect((await bob.get('/chargeregularizations')).body).toEqual([]);
    expect((await bob.get(`/chargeregularizations/${_id}`)).status).toBe(404);
    expect(
      (
        await bob.post(`/chargeregularizations/${_id}/apply`, {
          term: DECEMBER
        })
      ).status
    ).toBe(404);
    await bob.delete(`/chargeregularizations/${_id}`);
    expect((await alice.get(`/chargeregularizations/${_id}`)).status).toBe(200);
  });

  it("does not compute or post a regularization for another organization's tenant", async () => {
    const { tenant } = await rentOut(alice);
    const before = (await decemberOf(alice, tenant._id)).totalAmount;

    const created = await bob.post(
      '/chargeregularizations',
      yearlyCharges(tenant._id)
    );
    // Alice's tenant's rents are not read: nothing was called
    expect(created.body.computed.provisionsCalled).toBe(0);

    const applied = await bob.post(
      `/chargeregularizations/${created.body._id}/apply`,
      { term: DECEMBER }
    );
    expect(applied.status).toBe(404);
    expect((await decemberOf(alice, tenant._id)).totalAmount).toBe(before);
  });
});

describe('colocations', () => {
  it('shares a dwelling between tenants and splits its common charges', async () => {
    const tom = (await rentOut(alice, { name: 'Tom' })).tenant;
    const { tenant: ann, property } = await rentOut(alice, {
      name: 'Ann',
      rent: 600
    });

    const created = await alice.post('/colocations', {
      propertyId: property._id,
      name: 'Flatshare',
      members: [{ tenantId: tom._id }, { tenantId: ann._id }]
    });
    expect(created.status).toBe(200);
    // no share given: equal shares
    expect(created.body.members).toMatchObject([
      { tenantId: tom._id, sharePercent: 50, tenant: { name: 'Tom' } },
      { tenantId: ann._id, sharePercent: 50, tenant: { name: 'Ann' } }
    ]);

    const regularized = await alice.post(
      `/colocations/${created.body._id}/regularize`,
      {
        periodStart: '2026-01-01',
        periodEnd: '2026-12-31',
        lines: [{ label: 'electricity', amount: 300, recoverable: true }]
      }
    );
    expect(regularized.status).toBe(200);
    expect(
      regularized.body.map(({ tenantId, lines }) => ({
        tenantId,
        amount: lines[0].amount
      }))
    ).toEqual([
      { tenantId: tom._id, amount: 150 },
      { tenantId: ann._id, amount: 150 }
    ]);
  });

  it("does not expose another organization's colocations or tenants", async () => {
    const { tenant, property } = await rentOut(alice, { name: 'Tom' });
    const { _id } = (
      await alice.post('/colocations', {
        propertyId: property._id,
        name: 'Flatshare',
        members: [{ tenantId: tenant._id }]
      })
    ).body;

    expect((await bob.get('/colocations')).body).toEqual([]);
    expect((await bob.get(`/colocations/${_id}`)).status).toBe(404);

    // a colocation naming Alice's tenant does not reveal it
    const planted = await bob.post('/colocations', {
      name: 'Probe',
      members: [{ tenantId: tenant._id }]
    });
    expect(planted.body.members[0].tenant).toBeFalsy();
    expect(JSON.stringify(planted.body)).not.toContain('Tom');
  });
});
