/* eslint-env node, mocha */
import { jest } from '@jest/globals';

const YEAR = 2026;

let dbTenants = [];

// The deposit computation is the real one: only the database access is faked.
const Deposit = await import('@bayle/common/dist/utils/deposit.js');

jest.unstable_mockModule('@bayle/common', () => ({
  Deposit,
  Collections: {
    Tenant: {
      aggregate: () => Promise.resolve(dbTenants)
    }
  }
}));

// i18n would otherwise try to read/write locale files from disk.
const i18nMock = {
  setLocale: jest.fn(),
  __: jest.fn((phrase) => phrase)
};
jest.unstable_mockModule('i18n', () => ({ default: i18nMock }));

const AccountingManager = await import('../../managers/accountingmanager.js');

// Tenants as the aggregation returns them: properties flattened, rents
// filtered on the requested year, incoming/outgoing precomputed.
function tenant(overrides = {}) {
  return {
    _id: 'tenant-1',
    realmId: 'realm-1',
    name: 'Doe',
    reference: 'REF-1',
    incoming: false,
    outgoing: false,
    beginDate: new Date(2024, 0, 15),
    endDate: new Date(YEAR + 3, 11, 31),
    guaranty: 900,
    properties: [
      { _id: 'property-1', name: 'Flat', type: 'apartment' },
      { _id: 'property-2', name: 'Car park', type: 'parking' }
    ],
    rents: [
      {
        year: YEAR,
        month: 3,
        payments: [
          {
            date: '15/03/2026',
            type: 'transfer',
            amount: 200,
            reference: 'TR-1'
          }
        ],
        total: { balance: 0, grandTotal: 800, payment: 200 }
      }
    ],
    depositRetained: 0,
    ...overrides
  };
}

const realm = { _id: 'realm-1', locale: 'en-US', currency: 'USD' };

async function callAll() {
  let payload;
  await AccountingManager.all(
    { realm, params: { year: String(YEAR) } },
    { json: (data) => (payload = data) }
  );
  return payload;
}

async function callCsv(csvHandler) {
  const res = { header: jest.fn(), send: jest.fn((data) => data) };
  await csvHandler({ realm, params: { year: String(YEAR) } }, res);
  expect(res.header).toHaveBeenCalledWith('Content-Type', 'text/csv');
  expect(res.send).toHaveBeenCalledTimes(1);
  return res.send.mock.calls[0][0];
}

beforeEach(() => {
  dbTenants = [];
  jest.clearAllMocks();
});

describe('accountingmanager incoming tenants', () => {
  it('reports the tenants who moved in during the year, with their raw dates', async () => {
    dbTenants = [
      tenant({ incoming: true, beginDate: new Date(YEAR, 1, 1) }),
      tenant({ _id: 'tenant-2', name: 'Smith', incoming: false })
    ];

    const { incomingTenants } = await callAll();

    expect(incomingTenants).toHaveLength(1);
    expect(incomingTenants[0]).toMatchObject({
      _id: 'tenant-1',
      name: 'Doe',
      reference: 'REF-1',
      guaranty: 900
    });
    // raw mode keeps Date instances and structured properties
    expect(incomingTenants[0].beginDate).toEqual(new Date(YEAR, 1, 1));
    expect(incomingTenants[0].properties).toEqual([
      { _id: 'property-1', name: 'Flat', type: 'apartment' },
      { _id: 'property-2', name: 'Car park', type: 'parking' }
    ]);
  });
});

describe('accountingmanager csv exports', () => {
  it('exports incoming tenants with localized dates and currency', async () => {
    dbTenants = [
      tenant({
        incoming: true,
        beginDate: new Date(YEAR, 1, 1),
        endDate: new Date(YEAR + 2, 0, 31),
        terminationDate: new Date(YEAR, 5, 30)
      })
    ];

    const csv = await callCsv(AccountingManager.csv.incomingTenants);

    expect(i18nMock.setLocale).toHaveBeenCalledWith('en-US');
    // header row built from i18n labels
    expect(csv).toContain('"Name";"Reference";"Properties"');
    expect(csv).toContain('"Doe"');
    // dates formatted for the locale, properties joined on newlines
    expect(csv).toContain('02/01/2026');
    expect(csv).toContain('06/30/2026');
    expect(csv).toContain('Flat\nCar park');
    // amounts formatted as currency
    expect(csv).toContain('$900.00');
  });

  it('exports an incoming tenant without termination date as an empty cell', async () => {
    dbTenants = [tenant({ incoming: true, terminationDate: undefined })];

    const csv = await callCsv(AccountingManager.csv.incomingTenants);

    expect(csv).toContain('"12/31/2029";""');
  });

  it('exports outgoing tenants with their deposit refund situation', async () => {
    dbTenants = [
      tenant({
        outgoing: true,
        terminationDate: new Date(YEAR, 2, 31),
        guaranty: 900,
        guarantyPayback: 400,
        guarantyPaybackDate: new Date(YEAR, 3, 15)
      })
    ];

    const csv = await callCsv(AccountingManager.csv.outgoingTenants);

    expect(csv).toContain('"Deposit still to refund"');
    expect(csv).toContain('"Doe"');
    // lease end localized, refund deadline 2 months later
    expect(csv).toContain('03/31/2026');
    expect(csv).toContain('05/31/2026');
    // 900 deposit, 400 paid back, nothing retained => 500 left to refund
    expect(csv).toContain('$500.00');
    // last rent balance: 200 paid on a 800 term
    expect(csv).toContain('-$600.00');
  });

  it('exports an outgoing tenant with no rent in the year on a zero balance', async () => {
    dbTenants = [
      tenant({
        outgoing: true,
        terminationDate: undefined,
        endDate: new Date(YEAR, 5, 30),
        guaranty: 0,
        rents: []
      })
    ];

    const csv = await callCsv(AccountingManager.csv.outgoingTenants);

    expect(csv).toContain('"Doe"');
    expect(csv).toContain('$0.00');
  });

  it('exports the settlements of the year, one column per month', async () => {
    dbTenants = [tenant()];

    const csv = await callCsv(AccountingManager.csv.settlements);

    expect(csv).toContain('"Tenant"');
    expect(csv).toContain('"January"');
    expect(csv).toContain('"December"');
    // the tenant cell aggregates identity, lease dates, deposit and properties
    expect(csv).toContain('Doe');
    expect(csv).toContain('REF-1');
    expect(csv).toContain('Deposit: {{deposit}}');
    expect(csv).toContain('Flat');
    // the March payment is detailed with its date, type, reference and amount
    expect(csv).toContain('15/03/2026 transfer TR-1');
    expect(csv).toContain('$200.00');
  });
});
