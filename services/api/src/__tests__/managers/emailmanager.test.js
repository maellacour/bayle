/* eslint-env node, mocha */
import { vi } from 'vitest';

let tenantFindCalls;
let dbTenants;
const axiosPost = vi.fn();

vi.doMock('@bayle/common', () => ({
  Collections: {
    Tenant: {
      find: vi.fn((query) => {
        tenantFindCalls.push(query);
        return { lean: async () => dbTenants };
      })
    }
  },
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  },
  Service: {
    getInstance: () => ({
      envConfig: { getValues: () => ({ EMAILER_URL: 'http://emailer/emailer' }) }
    })
  }
}));

vi.doMock('axios', () => ({ default: { post: axiosPost } }));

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
  const res = { json: vi.fn() };
  res.status = vi.fn(() => res);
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
    vi.clearAllMocks();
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
