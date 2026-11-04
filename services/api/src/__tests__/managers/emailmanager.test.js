/* eslint-env node, mocha */
import { jest } from '@jest/globals';

let tenantFindCalls;
let dbTenants;
const axiosPost = jest.fn();

jest.unstable_mockModule('@bayle/common', () => ({
  Collections: {
    Tenant: {
      find: jest.fn((query) => {
        tenantFindCalls.push(query);
        return { lean: async () => dbTenants };
      })
    }
  },
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
  },
  Service: {
    getInstance: () => ({
      envConfig: { getValues: () => ({ EMAILER_URL: 'http://emailer/emailer' }) }
    })
  }
}));

jest.unstable_mockModule('axios', () => ({ default: { post: axiosPost } }));

const { send } = await import('../../managers/emailmanager.js');

const makeReq = (tenantIds) => ({
  realm: { _id: 'realm-a' },
  headers: {
    authorization: 'Bearer token',
    organizationid: 'realm-a',
    'accept-language': 'en'
  },
  body: { document: 'invoice', tenantIds, year: 2024, month: 3 }
});

const makeRes = () => {
  const res = { json: jest.fn() };
  res.status = jest.fn(() => res);
  return res;
};

describe('email sending from the api', () => {
  beforeEach(() => {
    tenantFindCalls = [];
    dbTenants = [{ _id: 'tenant-1', name: 'John Tenant' }];
    axiosPost.mockReset();
    axiosPost.mockResolvedValue({
      data: [
        {
          templateName: 'invoice',
          recordId: 'tenant-1',
          params: { term: 2024030100 },
          email: 'j@x.com',
          status: {}
        }
      ]
    });
    jest.clearAllMocks();
  });

  // this realm filter is what the emailer trusts: it must never be removed
  it('only emails tenants belonging to the caller organization', async () => {
    const res = makeRes();

    await send(makeReq(['tenant-1', 'foreign-tenant']), res);

    expect(tenantFindCalls[0]).toEqual({
      _id: { $in: ['tenant-1', 'foreign-tenant'] },
      realmId: 'realm-a'
    });
    // only the realm-scoped tenant produced a send
    expect(axiosPost).toHaveBeenCalledTimes(1);
    expect(axiosPost.mock.calls[0][1].recordId).toEqual('tenant-1');
    expect(axiosPost.mock.calls[0][2].headers.organizationid).toEqual(
      'realm-a'
    );
    expect(res.json).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalledWith(500);
  });

  it('reports a send failure without failing the whole batch', async () => {
    axiosPost.mockRejectedValue(new Error('emailer down'));
    const res = makeRes();

    await send(makeReq(['tenant-1']), res);

    expect(res.status).toHaveBeenCalledWith(500);
    const [statusList] = res.json.mock.calls[0];
    expect(statusList[0].error).toBeDefined();
  });
});
