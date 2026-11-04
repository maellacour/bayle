// Tests the shared charge-regularizations endpoint (compiled output, same
// pattern as tenants.test.js). The regularization maths live in
// @bayle/common (Charges) and are tested there; here they are mocked and
// the controller's own filtering/rounding/wiring is asserted.
import { jest } from '@jest/globals';

let dbTenant;
let dbRegularizations;
let findOneCalls;
let findCalls;
let sortCalls;

const computeRegularization = jest.fn(() => ({
  provisionsCalled: 120,
  recoverableTotal: 100.5,
  balance: 19.5
}));

jest.unstable_mockModule('@bayle/common', () => ({
  Charges: { computeRegularization },
  Collections: {
    ChargeRegularization: {
      find: jest.fn((query) => {
        findCalls.push(query);
        return {
          sort: (order) => {
            sortCalls.push(order);
            return { lean: async () => dbRegularizations };
          }
        };
      })
    },
    Tenant: {
      findOne: jest.fn((query) => {
        findOneCalls.push(query);
        return { lean: async () => dbTenant };
      })
    }
  },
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

const { getSharedChargeRegularizations } = await import(
  '../../dist/controllers/chargeregularizations.js'
);

const makeRes = () => ({ json: jest.fn() });

describe('shared charge regularizations', () => {
  beforeEach(() => {
    dbTenant = null;
    dbRegularizations = [];
    findOneCalls = [];
    findCalls = [];
    sortCalls = [];
    computeRegularization.mockClear();
  });

  it('rejects sessions without an email', async () => {
    await expect(
      getSharedChargeRegularizations({ params: { tenantId: 't1' } }, makeRes())
    ).rejects.toThrow('unauthorized');
    await expect(
      getSharedChargeRegularizations(
        { user: {}, params: { tenantId: 't1' } },
        makeRes()
      )
    ).rejects.toThrow('unauthorized');
  });

  it('rejects when no tenant matches the id and the session email', async () => {
    await expect(
      getSharedChargeRegularizations(
        { user: { email: 'j.doe@x.com' }, params: { tenantId: 't1' } },
        makeRes()
      )
    ).rejects.toThrow('tenant not found');

    expect(findOneCalls[0]._id).toEqual('t1');
    const regex = findOneCalls[0]['contacts.email'].$regex;
    expect(regex.test('J.Doe@X.com')).toBe(true);
    expect(regex.test('jxdoe@x.com')).toBe(false);
    expect(findCalls).toHaveLength(0);
  });

  it('returns only shared regularizations, newest period first, with recoverable lines rounded', async () => {
    dbTenant = { _id: 't1', realmId: 'r1', rents: [{ term: 2026010100 }] };
    dbRegularizations = [
      {
        _id: 'reg-2026',
        periodStart: '2026-01-01',
        periodEnd: '2026-12-31',
        lines: [
          { label: 'Water', amount: 10.567, recoverable: true },
          { label: 'Owner insurance', amount: 99, recoverable: false },
          { label: 'Misc', recoverable: true }
        ],
        note: 'yearly statement'
      },
      {
        _id: 'reg-2025',
        periodStart: '2025-01-01',
        periodEnd: '2025-12-31'
      }
    ];
    const res = makeRes();

    await getSharedChargeRegularizations(
      { user: { email: 'j.doe@x.com' }, params: { tenantId: 't1' } },
      res
    );

    // the query is bound to the tenant, its realm and the shared flag, and
    // sorted by descending period end
    expect(findCalls[0]).toEqual({
      tenantId: 't1',
      realmId: 'r1',
      shared: true
    });
    expect(sortCalls[0]).toEqual({ periodEnd: -1 });

    // the maths are delegated to Charges.computeRegularization with the
    // tenant rents and the full (unfiltered) lines
    expect(computeRegularization).toHaveBeenCalledTimes(2);
    expect(computeRegularization).toHaveBeenNthCalledWith(
      1,
      dbTenant.rents,
      dbRegularizations[0].lines,
      '2026-01-01',
      '2026-12-31'
    );
    expect(computeRegularization).toHaveBeenNthCalledWith(
      2,
      dbTenant.rents,
      undefined,
      '2025-01-01',
      '2025-12-31'
    );

    expect(res.json).toHaveBeenCalledWith({
      results: [
        {
          id: 'reg-2026',
          periodStart: '2026-01-01',
          periodEnd: '2026-12-31',
          // the non-recoverable line is dropped, amounts are rounded to
          // cents and missing amounts become 0
          lines: [
            { label: 'Water', amount: 10.57 },
            { label: 'Misc', amount: 0 }
          ],
          provisionsCalled: 120,
          recoverableTotal: 100.5,
          balance: 19.5,
          note: 'yearly statement'
        },
        {
          id: 'reg-2025',
          periodStart: '2025-01-01',
          periodEnd: '2025-12-31',
          lines: [],
          provisionsCalled: 120,
          recoverableTotal: 100.5,
          balance: 19.5,
          note: ''
        }
      ]
    });
  });
});
