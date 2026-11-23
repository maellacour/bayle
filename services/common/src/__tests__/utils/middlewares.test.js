/* eslint-env node, mocha */
// Test the compiled output (the source is TypeScript with no Jest transform
// configured). jsonwebtoken and the Realm model are mocked: the first does
// not load on recent Node versions, the second would register mongoose
// models.
import { jest } from '@jest/globals';

let dbRealms;
// organization ids are ObjectIds: the middleware refuses anything else
const REALM_A = '64b7f0c2a1b2c3d4e5f6000a';
const REALM_B = '64b7f0c2a1b2c3d4e5f6000b';
const UNKNOWN_REALM = '64b7f0c2a1b2c3d4e5f6ffff';
const jwtVerify = jest.fn();

jest.unstable_mockModule('jsonwebtoken', () => ({
  verify: jwtVerify,
  default: { verify: jwtVerify }
}));

const toDoc = (realm) => ({ toObject: () => ({ ...realm }) });

jest.unstable_mockModule('../../../dist/collections/realm.js', () => ({
  default: {
    find: jest.fn(async (query) => {
      const email = query.members.$elemMatch.email;
      return dbRealms
        .filter((realm) => realm.members.some((m) => m.email === email))
        .map(toDoc);
    }),
    findOne: jest.fn(async (query) => {
      const found = query.applications
        ? dbRealms.find((realm) =>
            (realm.applications || []).some(
              (app) => app.clientId === query.applications.$elemMatch.clientId
            )
          )
        : dbRealms.find((realm) => String(realm._id) === String(query._id));
      return found ? toDoc(found) : null;
    })
  }
}));

const Middlewares = await import('../../../dist/utils/middlewares.js');
const { default: ServiceError } = await import(
  '../../../dist/utils/serviceerror.js'
);

const makeRes = () => ({ sendStatus: jest.fn(() => 'sent') });

const makeReq = ({ authorization, organizationid, cookies, user, path }) => ({
  headers: {
    ...(authorization ? { authorization } : {}),
    ...(organizationid ? { organizationid } : {})
  },
  cookies: cookies || {},
  path: path || '/tenants',
  user
});

describe('needAccessToken', () => {
  beforeEach(() => jest.clearAllMocks());

  it('rejects requests without a token', () => {
    const res = makeRes();
    Middlewares.needAccessToken('secret')(makeReq({}), res, jest.fn());
    expect(res.sendStatus).toHaveBeenCalledWith(401);
  });

  it('accepts a bearer token and sets the user principal', () => {
    jwtVerify.mockReturnValue({
      account: { email: 'landlord@x.com', role: undefined }
    });
    const req = makeReq({ authorization: 'Bearer tok' });
    const next = jest.fn();

    Middlewares.needAccessToken('secret')(req, makeRes(), next);

    expect(jwtVerify).toHaveBeenCalledWith('tok', 'secret');
    expect(req.user).toEqual({
      type: 'user',
      email: 'landlord@x.com',
      role: undefined
    });
    expect(next).toHaveBeenCalled();
  });

  it('accepts the tenant sessionToken cookie as the access token', () => {
    jwtVerify.mockReturnValue({
      account: { email: 'tenant@x.com', role: 'tenant' }
    });
    const req = makeReq({ cookies: { sessionToken: 'cookie-tok' } });
    const next = jest.fn();

    Middlewares.needAccessToken('secret')(req, makeRes(), next);

    expect(jwtVerify).toHaveBeenCalledWith('cookie-tok', 'secret');
    expect(req.user.role).toEqual('tenant');
    expect(next).toHaveBeenCalled();
  });

  it('rejects an invalid token', () => {
    jwtVerify.mockImplementation(() => {
      throw new Error('invalid signature');
    });
    const res = makeRes();

    Middlewares.needAccessToken('secret')(
      makeReq({ authorization: 'Bearer bad' }),
      res,
      jest.fn()
    );

    expect(res.sendStatus).toHaveBeenCalledWith(401);
  });

  it('rejects every request when the secret is not configured', () => {
    const res = makeRes();

    Middlewares.needAccessToken(undefined)(
      makeReq({ authorization: 'Bearer tok' }),
      res,
      jest.fn()
    );

    expect(res.sendStatus).toHaveBeenCalledWith(401);
    expect(jwtVerify).not.toHaveBeenCalled();
  });

  it('sets an application principal for M2M tokens', () => {
    jwtVerify.mockReturnValue({ application: { clientId: 'app-1' } });
    const req = makeReq({ authorization: 'Bearer tok' });
    const next = jest.fn();

    Middlewares.needAccessToken('secret')(req, makeRes(), next);

    expect(req.user).toEqual({ type: 'application', clientId: 'app-1' });
    expect(next).toHaveBeenCalled();
  });

  it('sets a service principal for internal service tokens', () => {
    jwtVerify.mockReturnValue({
      service: { serviceId: 'svc-1', realmId: REALM_A, role: 'administrator' }
    });
    const req = makeReq({ authorization: 'Bearer tok' });
    const next = jest.fn();

    Middlewares.needAccessToken('secret')(req, makeRes(), next);

    expect(req.user).toEqual({
      type: 'service',
      serviceId: 'svc-1',
      realmId: REALM_A,
      role: 'administrator'
    });
    expect(next).toHaveBeenCalled();
  });

  it('rejects a token carrying no known principal', () => {
    jwtVerify.mockReturnValue({ unexpected: true });
    const res = makeRes();

    Middlewares.needAccessToken('secret')(
      makeReq({ authorization: 'Bearer tok' }),
      res,
      jest.fn()
    );

    expect(res.sendStatus).toHaveBeenCalledWith(401);
  });
});

describe('checkOrganization', () => {
  const landlord = { type: 'user', email: 'landlord@a.com' };

  beforeEach(() => {
    dbRealms = [
      {
        _id: REALM_A,
        members: [{ email: 'landlord@a.com', role: 'administrator' }],
        applications: []
      },
      {
        _id: REALM_B,
        members: [{ email: 'other@b.com', role: 'administrator' }],
        applications: []
      }
    ];
    jest.clearAllMocks();
  });

  it('resolves the realm and role for a member of the organization', async () => {
    const req = makeReq({
      authorization: 'Bearer tok',
      organizationid: REALM_A,
      user: { ...landlord }
    });
    const next = jest.fn();

    await Middlewares.checkOrganization()(req, makeRes(), next);

    expect(next).toHaveBeenCalled();
    expect(req.realm._id).toEqual(REALM_A);
    expect(req.user.role).toEqual('administrator');
  });

  // the multi-tenant boundary: naming another organization in the header
  // must never grant access to it
  it('rejects an organization the user is not a member of', async () => {
    const req = makeReq({
      authorization: 'Bearer tok',
      organizationid: REALM_B,
      user: { ...landlord }
    });
    const res = makeRes();
    const next = jest.fn();

    await Middlewares.checkOrganization()(req, res, next);

    expect(res.sendStatus).toHaveBeenCalledWith(404);
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects an unknown organization or a missing header', async () => {
    const res = makeRes();
    await Middlewares.checkOrganization()(
      makeReq({
        authorization: 'Bearer tok',
        organizationid: UNKNOWN_REALM,
        user: { ...landlord }
      }),
      res,
      jest.fn()
    );
    expect(res.sendStatus).toHaveBeenCalledWith(404);

    const res2 = makeRes();
    await Middlewares.checkOrganization()(
      makeReq({ authorization: 'Bearer tok', user: { ...landlord } }),
      res2,
      jest.fn()
    );
    expect(res2.sendStatus).toHaveBeenCalledWith(404);
  });

  // regression: the malformed id reached the realm query, which threw; the
  // rejection was unhandled and Node exited, taking the service down
  it('rejects a malformed organization id without querying it', async () => {
    const Realm = (await import('../../../dist/collections/realm.js')).default;
    const res = makeRes();
    const next = jest.fn();

    await Middlewares.checkOrganization()(
      makeReq({
        authorization: 'Bearer tok',
        organizationid: 'not-an-id',
        user: { ...landlord }
      }),
      res,
      next
    );

    expect(res.sendStatus).toHaveBeenCalledWith(404);
    expect(Realm.findOne).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it('hands a failed realm query to the error handler', async () => {
    const Realm = (await import('../../../dist/collections/realm.js')).default;
    const failure = new Error('connection lost');
    Realm.find.mockRejectedValueOnce(failure);
    const next = jest.fn();

    await Middlewares.checkOrganization()(
      makeReq({
        authorization: 'Bearer tok',
        organizationid: REALM_A,
        user: { ...landlord }
      }),
      makeRes(),
      next
    );

    expect(next).toHaveBeenCalledWith(failure);
  });

  // contract relied upon by the services: a tenant cookie session skips the
  // organization resolution entirely, so req.realm stays unset and every
  // landlord-only route must additionally check the role and req.realm
  it('skips organization checks for tenant cookie sessions', async () => {
    const req = makeReq({
      cookies: { sessionToken: 'tok' },
      organizationid: REALM_B,
      user: { type: 'user', email: 'tenant@x.com', role: 'tenant' }
    });
    const next = jest.fn();

    await Middlewares.checkOrganization()(req, makeRes(), next);

    expect(next).toHaveBeenCalled();
    expect(req.realm).toBeUndefined();
  });

  it('skips the organization resolution when listing the realms', async () => {
    const req = makeReq({
      authorization: 'Bearer tok',
      user: { ...landlord },
      path: '/realms'
    });
    const next = jest.fn();

    await Middlewares.checkOrganization()(req, makeRes(), next);

    expect(next).toHaveBeenCalled();
    expect(req.realms.map(({ _id }) => _id)).toEqual([REALM_A]);
    expect(req.realm).toBeUndefined();
  });

  it('resolves the realm and role of an application by its clientId', async () => {
    dbRealms[0].applications = [{ clientId: 'app-1', role: 'operator' }];
    const req = makeReq({
      authorization: 'Bearer tok',
      organizationid: REALM_A,
      user: { type: 'application', clientId: 'app-1' }
    });
    const next = jest.fn();

    await Middlewares.checkOrganization()(req, makeRes(), next);

    expect(next).toHaveBeenCalled();
    expect(req.realm._id).toEqual(REALM_A);
    expect(req.user.role).toEqual('operator');
  });

  it('rejects an application with an unknown clientId', async () => {
    const req = makeReq({
      authorization: 'Bearer tok',
      organizationid: REALM_A,
      user: { type: 'application', clientId: 'ghost' }
    });
    const res = makeRes();
    const next = jest.fn();

    await Middlewares.checkOrganization()(req, res, next);

    expect(req.realms).toEqual([]);
    expect(res.sendStatus).toHaveBeenCalledWith(404);
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects an application naming an organization it does not belong to', async () => {
    dbRealms[0].applications = [{ clientId: 'app-1', role: 'operator' }];
    const req = makeReq({
      authorization: 'Bearer tok',
      organizationid: REALM_B,
      user: { type: 'application', clientId: 'app-1' }
    });
    const res = makeRes();

    await Middlewares.checkOrganization()(req, res, jest.fn());

    expect(res.sendStatus).toHaveBeenCalledWith(404);
  });

  it('rejects an application the realm no longer grants a role to', async () => {
    dbRealms[0].applications = [{ clientId: 'app-1' }];
    const req = makeReq({
      authorization: 'Bearer tok',
      organizationid: REALM_A,
      user: { type: 'application', clientId: 'app-1' }
    });
    const res = makeRes();
    const next = jest.fn();

    await Middlewares.checkOrganization()(req, res, next);

    expect(res.sendStatus).toHaveBeenCalledWith(404);
    expect(next).not.toHaveBeenCalled();
  });

  it('resolves the realm of a service from the realmId of its token', async () => {
    const req = makeReq({
      authorization: 'Bearer tok',
      organizationid: REALM_A,
      user: {
        type: 'service',
        serviceId: 'svc-1',
        realmId: REALM_A,
        role: 'administrator'
      }
    });
    const next = jest.fn();

    await Middlewares.checkOrganization()(req, makeRes(), next);

    expect(next).toHaveBeenCalled();
    expect(req.realm._id).toEqual(REALM_A);
    // the service role comes from the token, not from the realm
    expect(req.user.role).toEqual('administrator');
  });

  it('rejects a service bound to an unknown realm', async () => {
    const req = makeReq({
      authorization: 'Bearer tok',
      organizationid: REALM_A,
      user: {
        type: 'service',
        serviceId: 'svc-1',
        realmId: 'ghost',
        role: 'administrator'
      }
    });
    const res = makeRes();
    const next = jest.fn();

    await Middlewares.checkOrganization()(req, res, next);

    expect(req.realms).toEqual([]);
    expect(res.sendStatus).toHaveBeenCalledWith(404);
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects an unknown principal type with a 500', async () => {
    const req = makeReq({
      authorization: 'Bearer tok',
      organizationid: REALM_A,
      user: { type: 'robot' }
    });
    const res = makeRes();

    await Middlewares.checkOrganization()(req, res, jest.fn());

    expect(res.sendStatus).toHaveBeenCalledWith(500);
  });
});

describe('notRoles', () => {
  it('blocks the listed roles and passes the others', () => {
    const block = Middlewares.notRoles(['tenant']);

    const res = makeRes();
    block({ user: { role: 'tenant' } }, res, jest.fn());
    expect(res.sendStatus).toHaveBeenCalledWith(403);

    const next = jest.fn();
    block({ user: { role: 'administrator' } }, makeRes(), next);
    expect(next).toHaveBeenCalled();

    // an unresolved role passes through: the organization check is the one
    // rejecting those requests
    const next2 = jest.fn();
    block({ user: {} }, makeRes(), next2);
    expect(next2).toHaveBeenCalled();

    const res2 = makeRes();
    block({}, res2, jest.fn());
    expect(res2.sendStatus).toHaveBeenCalledWith(401);
  });
});

describe('onlyRoles', () => {
  it('passes only the listed roles', () => {
    const only = Middlewares.onlyRoles(['administrator']);

    const next = jest.fn();
    only({ user: { role: 'administrator' } }, makeRes(), next);
    expect(next).toHaveBeenCalled();

    const res = makeRes();
    only({ user: { role: 'tenant' } }, res, jest.fn());
    expect(res.sendStatus).toHaveBeenCalledWith(403);
  });

  it('rejects requests without a user or a role', () => {
    const only = Middlewares.onlyRoles(['administrator']);

    const res = makeRes();
    only({}, res, jest.fn());
    expect(res.sendStatus).toHaveBeenCalledWith(401);

    const res2 = makeRes();
    only({ user: {} }, res2, jest.fn());
    expect(res2.sendStatus).toHaveBeenCalledWith(401);
  });
});

describe('onlyTypes', () => {
  it('passes only the listed principal types', () => {
    const only = Middlewares.onlyTypes(['user', 'application']);

    const next = jest.fn();
    only({ user: { type: 'application' } }, makeRes(), next);
    expect(next).toHaveBeenCalled();

    const res = makeRes();
    only({ user: { type: 'service' } }, res, jest.fn());
    expect(res.sendStatus).toHaveBeenCalledWith(403);
  });

  it('rejects requests without a user or a type', () => {
    const only = Middlewares.onlyTypes(['user']);

    const res = makeRes();
    only({}, res, jest.fn());
    expect(res.sendStatus).toHaveBeenCalledWith(401);

    const res2 = makeRes();
    only({ user: {} }, res2, jest.fn());
    expect(res2.sendStatus).toHaveBeenCalledWith(401);
  });
});

describe('asyncWrapper', () => {
  it('runs the wrapped handler', async () => {
    const handler = jest.fn(async () => undefined);
    const next = jest.fn();

    await Middlewares.asyncWrapper(handler)('req', 'res', next);

    expect(handler).toHaveBeenCalledWith('req', 'res', next);
    expect(next).not.toHaveBeenCalled();
  });

  it('forwards rejections to next', async () => {
    const boom = new Error('boom');
    const next = jest.fn();

    await Middlewares.asyncWrapper(async () => {
      throw boom;
    })('req', 'res', next);

    expect(next).toHaveBeenCalledWith(boom);
  });
});

describe('errorHandler', () => {
  const makeErrorRes = () => {
    const res = {};
    res.status = jest.fn(() => res);
    res.json = jest.fn(() => res);
    return res;
  };

  it('maps a ServiceError to its status code', () => {
    const res = makeErrorRes();

    Middlewares.errorHandler(
      new ServiceError('tenant not found', 404),
      {},
      res,
      jest.fn()
    );

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({
      status: 404,
      message: 'tenant not found',
      stack: expect.any(String)
    });
  });

  it('falls back to 500 for plain errors or missing status codes', () => {
    const res = makeErrorRes();
    Middlewares.errorHandler(new Error('boom'), {}, res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(500);

    const res2 = makeErrorRes();
    Middlewares.errorHandler(
      new ServiceError('no status', undefined),
      {},
      res2,
      jest.fn()
    );
    expect(res2.status).toHaveBeenCalledWith(500);
  });

  // the stack must never reach the clients in production
  it('includes the stack only outside production', () => {
    const res = makeErrorRes();
    Middlewares.errorHandler(new Error('boom'), {}, res, jest.fn());
    expect(res.json.mock.calls[0][0].stack).toEqual(expect.any(String));

    const nodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const prodRes = makeErrorRes();
      Middlewares.errorHandler(new Error('boom'), {}, prodRes, jest.fn());
      expect(prodRes.json).toHaveBeenCalledWith({
        status: 500,
        message: 'boom'
      });
    } finally {
      process.env.NODE_ENV = nodeEnv;
    }
  });
});
