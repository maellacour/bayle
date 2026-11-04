// Test the compiled output (the source is TypeScript with no Jest transform
// configured).
import { jest } from '@jest/globals';

let findCalls;
let findOneCalls;
let dbTenants;
let dbTenant;

jest.unstable_mockModule('@bayle/common', () => ({
  Collections: {
    Tenant: {
      find: jest.fn((query) => {
        findCalls.push(query);
        return { populate: async () => dbTenants };
      }),
      findOne: jest.fn((query) => {
        findOneCalls.push(query);
        return { populate: async () => dbTenant };
      })
    }
  },
  Deposit: {},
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

describe('tenant portal lookups', () => {
  beforeEach(() => {
    findCalls = [];
    findOneCalls = [];
    dbTenants = [];
    dbTenant = null;
  });

  // regression: the session email was compiled into an unanchored,
  // unescaped regex - substrings and `.`/`+` wildcards matched other
  // tenants' records across organizations
  it('matches the session email exactly, case-insensitively', async () => {
    const res = makeRes();

    await getAllTenants({ user: { email: 'j.doe+a@x.com' } }, res);

    expect(res.json).toHaveBeenCalledWith({ results: [] });
    const regex = findCalls[0]['contacts.email'].$regex;
    expect(regex.test('J.Doe+a@X.com')).toBe(true);
    expect(regex.test('jxdoe+a@x.com')).toBe(false);
    expect(regex.test('prefix-j.doe+a@x.com')).toBe(false);
    expect(regex.test('j.doe+a@x.com.evil.org')).toBe(false);
  });

  it('binds a single-tenant lookup to the id and the session email', async () => {
    await expect(
      getOneTenant(
        { user: { email: 'j.doe@x.com' }, params: { tenantId: 'tenant-1' } },
        makeRes()
      )
    ).rejects.toThrow('tenant not found');

    expect(findOneCalls[0]._id).toEqual('tenant-1');
    expect(findOneCalls[0]['contacts.email'].$regex.test('j.doe@x.com')).toBe(
      true
    );
  });

  it('rejects sessions without an email', async () => {
    await expect(getAllTenants({ user: {} }, makeRes())).rejects.toThrow(
      'unauthorized'
    );
  });
});
