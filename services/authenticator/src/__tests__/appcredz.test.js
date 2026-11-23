import express from 'express';
import { jest } from '@jest/globals';
import request from 'supertest';

let dbRealm;

const bcryptCompare = jest.fn();
const jwtSign = jest.fn(() => 'signed-token');
const jwtVerify = jest.fn();

jest.unstable_mockModule('@bayle/common', () => ({
  Collections: {
    Account: { findOne: jest.fn(), create: jest.fn() },
    Realm: {
      findOne: jest.fn(async () =>
        dbRealm ? { toObject: () => ({ ...dbRealm }) } : null
      )
    }
  },
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
  },
  Middlewares: {
    asyncWrapper: (handler) => (req, res, next) =>
      handler(req, res, next).catch(next),
    needAccessToken: () => (req, res, next) => next(),
    checkOrganization: () => (req, res, next) => next()
  },
  Service: {
    getInstance: () => ({
      envConfig: {
        getValues: () => ({
          ACCESS_TOKEN_SECRET: 'access-secret',
          REFRESH_TOKEN_SECRET: 'refresh-secret',
          RESET_TOKEN_SECRET: 'reset-secret',
          APPCREDZ_TOKEN_SECRET: 'appcredz-secret',
          EMAILER_URL: 'http://emailer',
          SIGNUP: false,
          TOKEN_COOKIE_ATTRIBUTES: { httpOnly: true },
          PRODUCTION: true
        })
      },
      redisClient: { get: jest.fn(), set: jest.fn(), del: jest.fn() }
    })
  },
  ServiceError: class ServiceError extends Error {
    constructor(message, status) {
      super(message);
      this.status = status;
    }
  }
}));

jest.unstable_mockModule('axios', () => ({ default: { post: jest.fn() } }));
jest.unstable_mockModule('bcrypt', () => ({
  default: { compare: bcryptCompare, hash: jest.fn() }
}));
// token contents are not what is under test here (signature, expiry and
// algorithm checks run against the real library in common's accesstoken tests)
jest.unstable_mockModule('jsonwebtoken', () => ({
  default: { sign: jwtSign, verify: jwtVerify, TokenExpiredError: class {} }
}));

const { default: landlordRouter } = await import('../routes/landlord.js');

const makeApp = (user) => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.cookies = {};
    if (user) {
      req.user = user;
    }
    next();
  });
  app.use(landlordRouter());
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) =>
    res.status(err.status || 500).json({ error: err.message })
  );
  return app;
};

const app = makeApp();

const m2mSignin = () =>
  request(app)
    .post('/signin')
    .send({ clientId: 'client-1', clientSecret: 'client-secret-jwt' });

describe('application (M2M) sign in', () => {
  beforeEach(() => {
    dbRealm = {
      _id: 'realm-a',
      applications: [
        {
          clientId: 'client-1',
          clientSecret: 'stored-bcrypt-hash',
          role: 'administrator'
        }
      ]
    };
    jwtVerify.mockReturnValue({ organizationId: 'realm-a', jti: 'client-1' });
    bcryptCompare.mockResolvedValue(true);
    jest.clearAllMocks();
  });

  it('exchanges valid credentials for a short-lived access token', async () => {
    const res = await m2mSignin();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      accessToken: 'signed-token',
      organizationId: 'realm-a'
    });
    expect(bcryptCompare).toHaveBeenCalledWith(
      'client-secret-jwt',
      'stored-bcrypt-hash'
    );
    // no refresh token for applications
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('rejects a clientId that does not match the secret', async () => {
    jwtVerify.mockReturnValue({ organizationId: 'realm-a', jti: 'other' });
    expect((await m2mSignin()).status).toBe(401);
  });

  it('rejects revoked applications', async () => {
    dbRealm.applications = [];
    expect((await m2mSignin()).status).toBe(401);
  });

  it('rejects a wrong secret', async () => {
    bcryptCompare.mockResolvedValue(false);
    expect((await m2mSignin()).status).toBe(401);
  });
});

describe('application credentials creation', () => {
  it('is reserved to administrators', async () => {
    const renterApp = makeApp({ type: 'user', role: 'renter' });

    const res = await request(renterApp)
      .post('/appcredz')
      .send({ expiry: '2030-01-01', organizationId: 'realm-a' });

    expect(res.status).toBe(403);
  });

  it('issues a clientId and clientSecret to administrators', async () => {
    const adminApp = makeApp({ type: 'user', role: 'administrator' });

    const res = await request(adminApp)
      .post('/appcredz')
      .send({ expiry: '2030-01-01', organizationId: 'realm-a' });

    expect(res.status).toBe(200);
    expect(res.body.clientId).toBeDefined();
    expect(res.body.clientSecret).toEqual('signed-token');
  });
});
