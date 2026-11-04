// Tests the tenant -> API response mapping (compiled output, like
// tenants.test.js). The clock is pinned with fake timers so the
// "last term" (YYYYMMDDHH of now) is stable; moment itself is real.
import { jest } from '@jest/globals';

let dbTenant;
let dbTenants;

const depositInfo = jest.fn(({ guaranty, guarantyPayback, retained } = {}) => ({
  remaining: Math.max(
    0,
    (guaranty || 0) - (retained || 0) - (guarantyPayback || 0)
  )
}));
const retainedAmount = jest.fn(() => 100);

jest.unstable_mockModule('@bayle/common', () => ({
  Collections: {
    Tenant: {
      find: jest.fn(() => ({ populate: async () => dbTenants })),
      findOne: jest.fn(() => ({ populate: async () => dbTenant }))
    }
  },
  Deposit: { depositInfo, retainedAmount },
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
  },
  ServiceError: class ServiceError extends Error {
    constructor(message, status) {
      super(message);
      this.status = status;
    }
  }
}));

const { getAllTenants, getOneTenant } = await import(
  '../../dist/controllers/tenants.js'
);

const makeRes = () => ({ json: jest.fn() });

// now = 2026-06-15T10:30 local => lastTerm = 2026061510, current month
// starts on 2026-06-01
const NOW = new Date(2026, 5, 15, 10, 30, 0);

const landlordRealm = {
  name: 'ACME Properties',
  addresses: [{ street1: '10 avenue Foch', zipCode: '75116', city: 'Paris' }],
  contacts: [{ name: 'Bob Manager', email: 'bob@acme.com', phone: '0100' }],
  currency: 'EUR',
  locale: 'fr-FR'
};

// Active monthly lease: one paid, one partially paid, one unpaid and one
// future term.
const activeTenant = {
  _id: 'tenant-1',
  name: 'Alice Doe',
  contacts: [{ name: 'Alice Doe', email: 'alice@x.com', phone: '0601020304' }],
  street1: '1 rue de la Paix',
  street2: 'Bat B',
  zipCode: '75002',
  city: 'Paris',
  realmId: landlordRealm,
  leaseId: { name: '369', timeRange: 'months' },
  beginDate: '2026-01-01',
  endDate: '2026-12-31',
  guaranty: 900,
  guarantyPayback: 0,
  properties: [
    {
      property: {
        _id: 'prop-1',
        name: 'Apartment 1',
        description: 'Nice flat',
        type: 'apartment'
      }
    }
  ],
  rents: [
    {
      term: 2026040100,
      total: {
        preTaxAmount: 500,
        charges: 50,
        vat: 55,
        grandTotal: 605,
        payment: 605,
        balance: 0
      },
      payments: [
        { type: 'transfer', date: '2026-04-05', reference: 'TR-1', amount: 605 }
      ]
    },
    {
      term: 2026050100,
      total: {
        preTaxAmount: 500,
        charges: 50,
        vat: 55,
        grandTotal: 605,
        payment: 300,
        balance: -305
      },
      payments: [
        { type: 'cash', date: '2026-05-04', reference: 'CA-1', amount: 300 },
        { type: 'check', date: '2026-05-20', reference: 'CH-1' }
      ]
    },
    {
      term: 2026060100,
      total: {
        preTaxAmount: 500,
        charges: 50,
        vat: 55,
        grandTotal: 605,
        payment: 0,
        balance: -605
      },
      payments: []
    },
    {
      term: 2026070100,
      total: {
        preTaxAmount: 500,
        charges: 50,
        vat: 55,
        grandTotal: 605,
        payment: 0,
        balance: 0
      },
      payments: []
    }
  ]
};

// Terminated lease (termination date wins over the end date), settled last
// term (balance 0) and no properties field at all.
const terminatedTenant = {
  _id: 'tenant-2',
  name: 'Bob Roe',
  contacts: [{ name: 'Bob Roe', email: 'bob@x.com', phone: '0605' }],
  realmId: landlordRealm,
  leaseId: { name: 'Lease B', timeRange: 'months' },
  beginDate: '2025-10-01',
  endDate: '2026-12-31',
  terminationDate: '2026-09-30',
  rents: [
    {
      term: 2026060100,
      total: {
        preTaxAmount: 200,
        charges: 20,
        vat: 0,
        grandTotal: 220,
        payment: 220,
        balance: 0
      },
      payments: [
        { type: 'cash', date: '2026-06-03', reference: 'B-1', amount: 220 }
      ]
    }
  ]
};

// Lease already ended (end date in the past, no termination), last term
// overpaid (positive balance).
const endedTenant = {
  _id: 'tenant-3',
  name: 'Carol Poe',
  contacts: [{ name: 'Carol Poe', email: 'carol@x.com', phone: '0607' }],
  realmId: landlordRealm,
  leaseId: { name: 'Lease C', timeRange: 'months' },
  beginDate: '2025-06-11',
  endDate: '2026-06-10',
  properties: [],
  rents: [
    {
      term: 2026060100,
      total: {
        preTaxAmount: 100,
        charges: 0,
        vat: 0,
        grandTotal: 100,
        payment: 350,
        balance: 250
      },
      payments: [
        { type: 'transfer', date: '2026-06-02', reference: 'C-1', amount: 350 }
      ]
    }
  ]
};

describe('tenant response mapping', () => {
  beforeAll(() => {
    jest.useFakeTimers({ now: NOW });
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    dbTenant = null;
    dbTenants = [];
    depositInfo.mockClear();
    retainedAmount.mockClear();
  });

  it('rejects a single-tenant lookup without a session email', async () => {
    await expect(
      getOneTenant({ user: {}, params: { tenantId: 'tenant-1' } }, makeRes())
    ).rejects.toThrow('unauthorized');
  });

  it('maps an active tenant: identity, landlord, rent totals and invoices', async () => {
    dbTenant = activeTenant;
    const res = makeRes();

    await getOneTenant(
      { user: { email: 'alice@x.com' }, params: { tenantId: 'tenant-1' } },
      res
    );

    expect(res.json).toHaveBeenCalledTimes(1);
    const { results } = res.json.mock.calls[0][0];
    expect(results).toHaveLength(1);
    const { tenant, landlord, lease } = results[0];

    expect(tenant).toEqual({
      id: 'tenant-1',
      name: 'Alice Doe',
      contacts: [
        { name: 'Alice Doe', email: 'alice@x.com', phone1: '0601020304' }
      ],
      addresses: [
        {
          street1: '1 rue de la Paix',
          street2: 'Bat B',
          zipCode: '75002',
          city: 'Paris',
          state: '',
          country: ''
        }
      ]
    });

    expect(landlord).toEqual({
      name: 'ACME Properties',
      addresses: landlordRealm.addresses,
      contacts: landlordRealm.contacts,
      currency: 'EUR',
      locale: 'fr-FR'
    });

    expect(lease.name).toEqual('369');
    expect(lease.beginDate).toEqual('2026-01-01');
    expect(lease.endDate).toEqual('2026-12-31');
    expect(lease.terminationDate).toBeUndefined();
    expect(lease.timeRange).toEqual('months');
    expect(lease.status).toEqual('active');

    // rent amounts come from the first term
    expect(lease.rent).toEqual({
      totalPreTaxAmount: 500,
      totalChargesAmount: 50,
      totalVatAmount: 55,
      totalAmount: 605
    });

    expect(lease.properties).toEqual([
      {
        id: 'prop-1',
        name: 'Apartment 1',
        description: 'Nice flat',
        type: 'apartment'
      }
    ]);
    expect(lease.documents).toEqual([]);

    // balance of the term closest to now (June, unpaid)
    expect(lease.balance).toEqual(-605);

    // 2026-06-01 -> 2026-12-31 = 6.97 months, rounded up; the balance is
    // negative so no iteration is considered already paid
    expect(lease.remainingIterations).toEqual(7);
    expect(lease.remainingIterationsToPay).toEqual(7);

    // deposit wiring: retained amount computed from the rents, remainder
    // returned by depositInfo
    expect(retainedAmount).toHaveBeenCalledWith(activeTenant.rents);
    expect(depositInfo).toHaveBeenCalledWith({
      guaranty: 900,
      guarantyPayback: 0,
      retained: 100
    });
    expect(lease.deposit).toEqual(800);

    // invoices: future term excluded, sorted by descending term
    expect(lease.invoices.map(({ term }) => term)).toEqual([
      2026060100, 2026050100, 2026040100
    ]);
    expect(lease.invoices[0]).toEqual({
      id: 'tenant-1-2026060100',
      term: 2026060100,
      balance: -605,
      grandTotal: 605,
      payment: 0,
      methods: [],
      status: 'unpaid',
      payments: []
    });
    expect(lease.invoices[1]).toEqual({
      id: 'tenant-1-2026050100',
      term: 2026050100,
      balance: -305,
      grandTotal: 605,
      payment: 300,
      methods: ['cash', 'check'],
      status: 'partially-paid',
      payments: [
        {
          date: '2026-05-04',
          method: 'cash',
          reference: 'CA-1',
          amount: 300
        },
        { date: '2026-05-20', method: 'check', reference: 'CH-1', amount: 0 }
      ]
    });
    expect(lease.invoices[2]).toEqual({
      id: 'tenant-1-2026040100',
      term: 2026040100,
      balance: 0,
      grandTotal: 605,
      payment: 605,
      methods: ['transfer'],
      status: 'paid',
      payments: [
        {
          date: '2026-04-05',
          method: 'transfer',
          reference: 'TR-1',
          amount: 605
        }
      ]
    });
  });

  it('maps terminated and ended leases with their remaining iterations', async () => {
    dbTenants = [terminatedTenant, endedTenant];
    const res = makeRes();

    await getAllTenants({ user: { email: 'bob@x.com' } }, res);

    const { results } = res.json.mock.calls[0][0];
    expect(results).toHaveLength(2);
    const [terminated, ended] = results.map((result) => result.lease);

    // termination date wins over the end date
    expect(terminated.status).toEqual('terminated');
    expect(terminated.terminationDate).toEqual('2026-09-30');
    // 2026-06-01 -> 2026-09-30 = 3.94 months rounded up to 4; the current
    // term is settled (balance 0) so one less iteration to pay
    expect(terminated.remainingIterations).toEqual(4);
    expect(terminated.remainingIterationsToPay).toEqual(3);
    expect(terminated.balance).toEqual(0);
    // no properties field on the tenant
    expect(terminated.properties).toEqual([]);
    expect(terminated.invoices).toEqual([
      {
        id: 'tenant-2-2026060100',
        term: 2026060100,
        balance: 0,
        grandTotal: 220,
        payment: 220,
        methods: ['cash'],
        status: 'paid',
        payments: [
          { date: '2026-06-03', method: 'cash', reference: 'B-1', amount: 220 }
        ]
      }
    ]);

    // end date in the past, no termination
    expect(ended.status).toEqual('ended');
    // 2026-06-01 -> 2026-06-10 rounds up to 1 iteration; the 250 overpaid
    // covers floor(250 / 100) = 2 more iterations
    expect(ended.balance).toEqual(250);
    expect(ended.remainingIterations).toEqual(1);
    expect(ended.remainingIterationsToPay).toEqual(-1);
    expect(ended.invoices[0].status).toEqual('paid');
  });
});
