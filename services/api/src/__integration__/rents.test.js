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

// a tenant renting in 2026 for 700 + 50 of charges a month
async function rentOut(landlord, { vatRatio } = {}) {
  const property = (
    await landlord.post('/properties', {
      type: 'apartment',
      name: 'Studio',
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
  const body = {
    name: 'Tom Tenant',
    isCompany: false,
    leaseId: lease._id,
    beginDate: '01/01/2026',
    endDate: '31/12/2026',
    ...(vatRatio ? { isVat: true, vatRatio } : {}),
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
  const tenant = (await landlord.post('/tenants', body)).body;
  return { tenant, body, property };
}

const settle = (landlord, tenantId, term, settlement) =>
  landlord.patch(`/rents/payment/${tenantId}/${term}`, {
    _id: tenantId,
    ...settlement
  });

const payment = (amount, date = '05/01/2026') => ({
  payments: [{ date, amount, type: 'transfer' }]
});

const rentsOf = async (landlord, tenantId) =>
  (await landlord.get(`/rents/tenant/${tenantId}`)).body.rents;

// balance: what earlier terms left unpaid (negative: a credit)
// newBalance: what this term leaves (negative: owed, positive: a credit)
const summary = ({
  term,
  balance,
  totalAmount,
  payment,
  newBalance,
  status
}) => ({
  term,
  balance,
  totalAmount,
  payment,
  newBalance,
  status
});

describe('rent computation', () => {
  it('carries an underpayment and an overpayment to the next terms', async () => {
    const { tenant } = await rentOut(alice);

    await settle(alice, tenant._id, 2026010100, payment(500));
    await settle(alice, tenant._id, 2026020100, payment(1100));

    const rents = await rentsOf(alice, tenant._id);
    expect(rents.slice(0, 3).map(summary)).toEqual([
      // 750 due, 500 paid: 250 owed
      {
        term: 2026010100,
        balance: 0,
        totalAmount: 750,
        payment: 500,
        newBalance: -250,
        status: 'partiallypaid'
      },
      // 750 + 250 due, 1100 paid: a credit of 100
      {
        term: 2026020100,
        balance: 250,
        totalAmount: 1000,
        payment: 1100,
        newBalance: 100,
        status: 'paid'
      },
      // 750 - 100 due, nothing paid
      {
        term: 2026030100,
        balance: -100,
        totalAmount: 650,
        payment: 0,
        newBalance: -650,
        status: 'notpaid'
      }
    ]);
  });

  it('applies a discount and an extra charge to the term', async () => {
    const { tenant } = await rentOut(alice);

    const res = await settle(alice, tenant._id, 2026010100, {
      ...payment(680),
      promo: 100,
      notepromo: 'water leak',
      extracharge: 30,
      noteextracharge: 'lost key'
    });

    expect(res.status).toBe(200);
    // 750 - 100 + 30
    expect(res.body).toMatchObject({
      promo: 100,
      extracharge: 30,
      totalAmount: 680,
      newBalance: 0,
      status: 'paid'
    });
  });

  it('replaces the payments of a term and recomputes the following ones', async () => {
    const { tenant } = await rentOut(alice);
    await settle(alice, tenant._id, 2026010100, payment(500));
    await settle(alice, tenant._id, 2026020100, payment(750));

    await settle(alice, tenant._id, 2026010100, payment(750, '06/01/2026'));

    const rents = await rentsOf(alice, tenant._id);
    expect(rents[0].payments).toMatchObject([
      { amount: 750, date: '06/01/2026' }
    ]);
    // the 250 owed is gone from february
    expect(summary(rents[1])).toMatchObject({
      balance: 0,
      totalAmount: 750,
      newBalance: 0,
      status: 'paid'
    });
  });

  it('adds the VAT of a liable tenant', async () => {
    const { tenant } = await rentOut(alice, { vatRatio: 0.2 });

    const [january] = await rentsOf(alice, tenant._id);

    // (700 + 50) * 1.2
    expect(january).toMatchObject({
      totalWithoutVatAmount: 750,
      vatAmount: 150,
      totalAmount: 900
    });
  });

  it('keeps the payments when the lease is extended', async () => {
    const { tenant, body } = await rentOut(alice);
    await settle(alice, tenant._id, 2026010100, payment(750));

    const res = await alice.patch(`/tenants/${tenant._id}`, {
      ...body,
      _id: tenant._id,
      endDate: '31/03/2027',
      properties: [
        {
          ...body.properties[0],
          exitDate: '31/03/2027',
          expenses: [
            { ...body.properties[0].expenses[0], endDate: '31/03/2027' }
          ]
        }
      ]
    });

    expect(res.status).toBe(200);
    const rents = await rentsOf(alice, tenant._id);
    expect(rents).toHaveLength(15);
    expect(rents[0]).toMatchObject({ payment: 750, status: 'paid' });
  });
});

describe('rents of a month', () => {
  it("lists the organization's rents of the month with their totals", async () => {
    const { tenant } = await rentOut(alice);
    await settle(alice, tenant._id, 2026030100, payment(750, '05/03/2026'));

    const res = await alice.get('/rents/2026/3');

    expect(res.status).toBe(200);
    const rent = res.body.rents.find(({ _id }) => _id === tenant._id);
    expect(rent).toMatchObject({ term: 2026030100, payment: 750 });
    expect(res.body.overview.totalPaid).toBeGreaterThanOrEqual(750);
  });

  it("does not list another organization's rents", async () => {
    await rentOut(alice);

    const res = await bob.get('/rents/2026/3');

    expect(res.status).toBe(200);
    expect(res.body.rents).toEqual([]);
    expect(res.body.overview).toMatchObject({ countAll: 0, totalToPay: 0 });
  });
});
