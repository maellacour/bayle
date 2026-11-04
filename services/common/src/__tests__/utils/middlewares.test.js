/* eslint-env node, mocha */
// Test the compiled output (the source is TypeScript with no Jest transform
// configured). jsonwebtoken and the Realm model are mocked: the first does
// not load on recent Node versions, the second would register mongoose
// models.
import { jest } from '@jest/globals';

let dbRealms;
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
      const found = dbRealms.find(
        (realm) => String(realm._id) === String(query._id)
      );
      return found ? toDoc(found) : null;
    })
  }
}));

const Middlewares = await import('../../../dist/utils/middlewares.js');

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
});

describe('checkOrganization', () => {
  const landlord = { type: 'user', email: 'landlord@a.com' };

  beforeEach(() => {
    dbRealms = [
      {
        _id: 'realm-a',
        members: [{ email: 'landlord@a.com', role: 'administrator' }],
        applications: []
      },
      {
        _id: 'realm-b',
        members: [{ email: 'other@b.com', role: 'administrator' }],
        applications: []
      }
    ];
    jest.clearAllMocks();
  });

  it('resolves the realm and role for a member of the organization', async () => {
    const req = makeReq({
      authorization: 'Bearer tok',
      organizationid: 'realm-a',
      user: { ...landlord }
    });
    const next = jest.fn();

    await Middlewares.checkOrganization()(req, makeRes(), next);

    expect(next).toHaveBeenCalled();
    expect(req.realm._id).toEqual('realm-a');
    expect(req.user.role).toEqual('administrator');
  });

  // the multi-tenant boundary: naming another organization in the header
  // must never grant access to it
  it('rejects an organization the user is not a member of', async () => {
    const req = makeReq({
      authorization: 'Bearer tok',
      organizationid: 'realm-b',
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
        organizationid: 'nope',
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

  // contract relied upon by the services: a tenant cookie session skips the
  // organization resolution entirely, so req.realm stays unset and every
  // landlord-only route must additionally check the role and req.realm
  it('skips organization checks for tenant cookie sessions', async () => {
    const req = makeReq({
      cookies: { sessionToken: 'tok' },
      organizationid: 'realm-b',
      user: { type: 'user', email: 'tenant@x.com', role: 'tenant' }
    });
    const next = jest.fn();

    await Middlewares.checkOrganization()(req, makeRes(), next);

    expect(next).toHaveBeenCalled();
    expect(req.realm).toBeUndefined();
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
