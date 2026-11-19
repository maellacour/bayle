/* eslint-env node, mocha */
import { jest } from '@jest/globals';

const REALM_ID = 'realm-1';
const REALM = { _id: REALM_ID };

// Data served by the Collections mock, reset before each test.
let dbTenants; // tenants returned to _findOccupants
let renewalTenants; // tenants returned to _renewLapsedContracts
let savedRents; // what updateOne persisted
let findQueries;
let updateOneCalls;
let demoMode;
let emailerResponse; // array => resolves, Error => rejects

const logger = {
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn()
};

jest.unstable_mockModule('@bayle/common', () => ({
  Collections: {
    Tenant: {
      find: (query) => {
        findQueries.push(query);
        return {
          // the renewal reads through populate(), _findOccupants through sort()
          populate: () => ({
            lean: () => Promise.resolve(structuredClone(renewalTenants))
          }),
          sort: () => ({
            lean: () => Promise.resolve(structuredClone(dbTenants))
          })
        };
      },
      findOne: () => ({
        lean: () =>
          Promise.resolve(
            structuredClone(
              savedRents
                ? { ...dbTenants[0], rents: savedRents }
                : dbTenants[0]
            )
          )
      }),
      updateOne: (filter, update) => {
        updateOneCalls.push({ filter, update });
        if (update.$set?.rents) {
          savedRents = update.$set.rents;
        }
        return Promise.resolve({ modifiedCount: 1 });
      }
    }
  },
  logger,
  Service: {
    getInstance: () => ({
      envConfig: {
        getValues: () => ({
          EMAILER_URL: 'http://emailer.test',
          DEMO_MODE: demoMode
        })
      }
    })
  },
  ServiceError: class ServiceError extends Error {
    constructor(message, statusCode) {
      super(message);
      this.statusCode = statusCode;
    }
  }
}));

const axiosGet = jest.fn(() => {
  if (emailerResponse instanceof Error) {
    return Promise.reject(emailerResponse);
  }
  return Promise.resolve({ data: emailerResponse });
});
jest.unstable_mockModule('axios', () => ({ default: { get: axiosGet } }));

const RentManager = await import('../../managers/rentmanager.js');
const Contract = await import('../../managers/contract.js');

// A monthly contract running from March to December 2026 (so the March term
// carries no balance rolled over from previous months), optionally with a
// payment on March.
function buildTenant({
  id = 'tenant-1',
  rent = 1000,
  marchPayment = 0,
  vatRatio = 0
} = {}) {
  const properties = [
    {
      propertyId: 'prop-1',
      rent,
      entryDate: new Date(2026, 2, 1),
      exitDate: new Date(2026, 11, 31),
      expenses: [],
      property: { _id: 'prop-1', name: 'Office', type: 'office' }
    }
  ];
  const contract = Contract.create({
    begin: new Date(2026, 2, 1),
    end: new Date(2026, 11, 31, 23, 59, 59),
    frequency: 'months',
    vatRate: vatRatio,
    properties
  });
  if (marchPayment > 0) {
    Contract.payTerm(contract, '2026030100', {
      payments: [{ amount: marchPayment, type: 'transfer', date: '05/03/2026' }],
      debts: [],
      discounts: [],
      description: ''
    });
  }

  return {
    _id: id,
    realmId: REALM_ID,
    name: id,
    frequency: 'months',
    beginDate: new Date(2026, 2, 1),
    endDate: new Date(2026, 11, 31, 23, 59, 59),
    discount: 0,
    vatRatio,
    rents: contract.rents,
    properties
  };
}

beforeEach(() => {
  dbTenants = [];
  renewalTenants = [];
  savedRents = undefined;
  findQueries = [];
  updateOneCalls = [];
  demoMode = true;
  emailerResponse = [];
  jest.clearAllMocks();
});

describe('rentmanager.all', () => {
  const req = (params = {}) => ({
    realm: REALM,
    params,
    headers: { authorization: 'Bearer x', 'accept-language': 'en' }
  });

  it('returns the rents of the requested month with their overview', async () => {
    dbTenants = [
      buildTenant({ id: 'paid', marchPayment: 1000 }),
      buildTenant({ id: 'partial', marchPayment: 400 }),
      buildTenant({ id: 'unpaid' })
    ];

    const res = { json: jest.fn() };
    await RentManager.all(req({ year: '2026', month: '03' }), res);

    const { overview, rents } = res.json.mock.calls[0][0];
    expect(rents).toHaveLength(3);
    expect(rents.every(({ term }) => term === 2026030100)).toBe(true);
    expect(overview).toMatchObject({
      countAll: 3,
      countPaid: 1,
      countPartiallyPaid: 1,
      countNotPaid: 1,
      totalToPay: 3000,
      totalPaid: 1400,
      totalNotPaid: 1600
    });

    // _findOccupants was scoped to the realm and to the month's terms
    const occupantsQuery = findQueries[findQueries.length - 1];
    expect(occupantsQuery.$and).toEqual([
      { realmId: REALM_ID },
      { 'rents.term': { $gte: 2026030100 } },
      { 'rents.term': { $lte: 2026033123 } }
    ]);
  });

  it('attaches the emailer activity to each rent', async () => {
    dbTenants = [buildTenant({ id: 'tenant-1' })];
    emailerResponse = [
      {
        recordId: 'tenant-1',
        templateName: 'rentcall',
        sentTo: 'a@b.c',
        sentDate: '2026-03-02'
      },
      {
        recordId: 'tenant-1',
        templateName: 'rentcall',
        sentTo: 'a@b.c',
        sentDate: '2026-03-10'
      },
      {
        recordId: 'tenant-1',
        templateName: 'invoice',
        sentTo: 'a@b.c',
        sentDate: '2026-03-12'
      }
    ];

    const res = { json: jest.fn() };
    await RentManager.all(req({ year: '2026', month: '03' }), res);

    const [rent] = res.json.mock.calls[0][0].rents;
    expect(rent.emailStatus.count.rentcall).toBe(2);
    expect(rent.emailStatus.count.invoice).toBe(1);
    expect(axiosGet).toHaveBeenCalledWith(
      'http://emailer.test/status/2026030100/2026033123',
      expect.objectContaining({
        headers: expect.objectContaining({ organizationid: REALM_ID })
      })
    );
  });

  // regression: the send log records failed sends with status 'failed'; they
  // were counted as documents sent
  it('ignores the failed sends of the emailer activity', async () => {
    dbTenants = [buildTenant({ id: 'tenant-1' })];
    emailerResponse = [
      {
        recordId: 'tenant-1',
        templateName: 'rentcall_reminder',
        sentTo: 'a@b.c',
        sentDate: '2026-03-15',
        status: 'failed',
        errorMessage: 'smtp down'
      },
      {
        recordId: 'tenant-1',
        templateName: 'rentcall',
        sentTo: 'a@b.c',
        sentDate: '2026-03-02',
        status: 'sent'
      },
      {
        // logged before the status field existed
        recordId: 'tenant-1',
        templateName: 'invoice',
        sentTo: 'a@b.c',
        sentDate: '2026-03-01'
      }
    ];

    const res = { json: jest.fn() };
    await RentManager.all(req({ year: '2026', month: '03' }), res);

    const [rent] = res.json.mock.calls[0][0].rents;
    expect(rent.emailStatus.status.rentcall_reminder).toBe(false);
    expect(rent.emailStatus.count.rentcall_reminder).toBe(0);
    expect(rent.emailStatus.count.rentcall).toBe(1);
    expect(rent.emailStatus.count.invoice).toBe(1);
  });

  it('defaults to the current month when none is requested', async () => {
    const res = { json: jest.fn() };
    await RentManager.all(req(), res);

    expect(res.json.mock.calls[0][0].overview.countAll).toBe(0);
  });

  it('survives an emailer outage outside demo mode', async () => {
    demoMode = false;
    emailerResponse = Object.assign(new Error('emailer down'), {
      data: { message: 'down' }
    });
    dbTenants = [buildTenant({ id: 'unpaid' })];

    const res = { json: jest.fn() };
    await RentManager.all(req({ year: '2026', month: '03' }), res);

    expect(logger.error).toHaveBeenCalled();
    expect(res.json.mock.calls[0][0].rents).toHaveLength(1);
  });

  it('logs and skips a renewal it cannot compute', async () => {
    renewalTenants = [
      {
        _id: 'broken',
        realmId: REALM_ID,
        frequency: 'months',
        beginDate: new Date(2020, 0, 1),
        endDate: new Date(2020, 11, 31),
        rents: [],
        // no properties: the contract engine refuses to regenerate the rents
        properties: undefined,
        leaseId: { renewable: true, timeRange: 'months', numberOfTerms: 12 }
      }
    ];

    const res = { json: jest.fn() };
    await RentManager.all(req({ year: '2026', month: '03' }), res);

    expect(logger.error).toHaveBeenCalled();
    expect(updateOneCalls).toHaveLength(0);
    expect(res.json).toHaveBeenCalled();
  });
});

describe('rentmanager payment settlements', () => {
  const makeReq = (body) => ({
    realm: REALM,
    params: {},
    headers: { authorization: 'Bearer x', 'accept-language': 'en' },
    body
  });

  it('update builds the term from the body and applies promo, extra charge and description', async () => {
    dbTenants = [buildTenant({ id: 'tenant-1', vatRatio: 0.2 })];

    const res = { json: jest.fn() };
    await RentManager.update(
      makeReq({
        _id: 'tenant-1',
        year: '2026',
        month: '03',
        payments: [
          { amount: '500', type: 'transfer', date: '05/03/2026' },
          { amount: 0, type: 'cash' }
        ],
        promo: 120,
        notepromo: 'maintenance promo',
        extracharge: 60,
        noteextracharge: 'late fee',
        description: 'march settlement'
      }),
      res
    );

    const rentData = res.json.mock.calls[0][0];
    expect(rentData.term).toBe(2026030100);
    expect(rentData.payment).toBe(500);
    // stored pre-tax (120 / 1.2), displayed with vat back on top
    expect(rentData.promo).toBe(120);
    expect(rentData.notepromo).toContain('maintenance promo');
    expect(rentData.extracharge).toBe(60);
    expect(rentData.noteextracharge).toContain('late fee');
    expect(rentData.description).toBe('march settlement');

    // the persisted update only touched the rents, scoped to the realm
    const persisted = updateOneCalls.find(({ update }) => update.$set?.rents);
    expect(persisted.filter).toEqual({ _id: 'tenant-1', realmId: REALM_ID });
    expect(Object.keys(persisted.update.$set)).toEqual(['rents']);
  });

  it('update clears an absent promo and extra charge', async () => {
    dbTenants = [buildTenant({ id: 'tenant-1' })];

    const res = { json: jest.fn() };
    await RentManager.update(
      makeReq({
        _id: 'tenant-1',
        year: '2026',
        month: '03',
        promo: 0,
        notepromo: 'stale note',
        extracharge: 0,
        noteextracharge: 'stale note'
      }),
      res
    );

    const rentData = res.json.mock.calls[0][0];
    expect(rentData.promo).toBe(0);
    expect(rentData.extracharge).toBe(0);
    expect(rentData.payment).toBe(0);
  });
});

describe('rentmanager rents of an occupant', () => {
  const req = (params) => ({
    realm: REALM,
    params,
    headers: { authorization: 'Bearer x', 'accept-language': 'en' }
  });

  it('rentsOfOccupant responds 404 when the tenant does not exist', async () => {
    const res = { json: jest.fn(), sendStatus: jest.fn() };
    await RentManager.rentsOfOccupant(req({ id: 'ghost' }), res);

    expect(res.sendStatus).toHaveBeenCalledWith(404);
    expect(res.json).not.toHaveBeenCalled();
  });

  it('rentsOfOccupant returns the occupant and its whole schedule', async () => {
    dbTenants = [buildTenant({ id: 'tenant-1', vatRatio: 0.2 })];

    const res = { json: jest.fn() };
    await RentManager.rentsOfOccupant(req({ id: 'tenant-1' }), res);

    const { occupant, rents } = res.json.mock.calls[0][0];
    expect(occupant._id).toBe('tenant-1');
    expect(rents).toHaveLength(10);
    expect(rents.every(({ vatRatio }) => vatRatio === 0.2)).toBe(true);
  });

  it('rentOfOccupantByTerm throws 404 when the tenant does not exist', async () => {
    await expect(
      RentManager.rentOfOccupantByTerm(
        req({ id: 'ghost', term: '2026030100' }),
        { json: jest.fn() }
      )
    ).rejects.toMatchObject({ message: 'tenant not found', statusCode: 404 });
  });

  it('rentOfOccupantByTerm throws 404 when no rent exists for the term', async () => {
    dbTenants = [buildTenant({ id: 'tenant-1' })];

    await expect(
      RentManager.rentOfOccupantByTerm(
        req({ id: 'tenant-1', term: '2030010100' }),
        { json: jest.fn() }
      )
    ).rejects.toMatchObject({ message: 'rent not found', statusCode: 404 });
  });

  it('flags the term being browsed as active', async () => {
    // the active flag compares the term with the current YYYYMMDDHH, which
    // only matches during the first hour of the term: pin the clock there
    jest.useFakeTimers({ now: new Date(2026, 2, 1, 0, 30) });
    try {
      dbTenants = [buildTenant({ id: 'tenant-1' })];

      const res = { json: jest.fn() };
      await RentManager.rentsOfOccupant(req({ id: 'tenant-1' }), res);
      expect(res.json.mock.calls[0][0].rents[0].active).toBe('active');

      const resByTerm = { json: jest.fn() };
      await RentManager.rentOfOccupantByTerm(
        req({ id: 'tenant-1', term: '2026030100' }),
        resByTerm
      );
      expect(resByTerm.json.mock.calls[0][0].active).toBe('active');
    } finally {
      jest.useRealTimers();
    }
  });

  it('rentOfOccupantByTerm returns the rent of the requested term', async () => {
    dbTenants = [buildTenant({ id: 'tenant-1', marchPayment: 400 })];

    const res = { json: jest.fn() };
    await RentManager.rentOfOccupantByTerm(
      req({ id: 'tenant-1', term: '2026030100' }),
      res
    );

    const rentData = res.json.mock.calls[0][0];
    expect(rentData.term).toBe(2026030100);
    expect(rentData.payment).toBe(400);
  });
});
