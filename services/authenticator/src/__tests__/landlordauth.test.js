import express from 'express';
import { jest } from '@jest/globals';
import request from 'supertest';

let redisStore;
let redisSetCalls;
let dbAccount;
let savedAccounts;
let createdAccounts;

const redisClient = {
  get: async (key) => redisStore.get(key) ?? null,
  set: async (key, value, options) => {
    redisStore.set(key, value);
    redisSetCalls.push({ key, value, options });
    return 'OK';
  },
  del: async (key) => {
    redisStore.delete(key);
    return 1;
  }
};

const bcryptCompare = jest.fn();
const axiosPost = jest.fn(async () => ({ status: 200 }));
let signCounter;
const jwtSign = jest.fn(() => `token-${++signCounter}`);
const jwtVerify = jest.fn(() => ({
  account: { email: 'landlord@a.com', firstname: 'Jane' }
}));

const accountQuery = (doc) => ({
  lean: async () => doc,
  then: (resolve, reject) => Promise.resolve(doc).then(resolve, reject)
});

jest.unstable_mockModule('@bayle/common', () => ({
  Collections: {
    Account: {
      findOne: jest.fn((query) =>
        accountQuery(
          dbAccount && dbAccount.email === query.email ? dbAccount : null
        )
      ),
      create: jest.fn(async (account) => {
        createdAccounts.push(account);
        return account;
      })
    },
    Realm: { findOne: jest.fn() }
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
          SIGNUP: true,
          TOKEN_COOKIE_ATTRIBUTES: { httpOnly: true, sameSite: 'strict' },
          PRODUCTION: true
        })
      },
      redisClient
    })
  },
  ServiceError: class ServiceError extends Error {
    constructor(message, status) {
      super(message);
      this.status = status;
    }
  }
}));

jest.unstable_mockModule('axios', () => ({ default: { post: axiosPost } }));
jest.unstable_mockModule('bcrypt', () => ({
  default: { compare: bcryptCompare, hash: jest.fn() }
}));
// token contents are not what is under test here (signature, expiry and
// algorithm checks run against the real library in common's accesstoken tests)
jest.unstable_mockModule('jsonwebtoken', () => ({
  default: { sign: jwtSign, verify: jwtVerify }
}));

const { default: landlordRouter } = await import('../routes/landlord.js');

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  req.cookies = Object.fromEntries(
    (req.headers.cookie || '')
      .split(';')
      .filter(Boolean)
      .map((cookie) => cookie.trim().split('='))
  );
  next();
});
app.use(landlordRouter());
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) =>
  res.status(err.status || 500).json({ error: err.message })
);

const signin = (body) => request(app).post('/signin').send(body);

describe('landlord sign in', () => {
  beforeEach(() => {
    redisStore = new Map();
    redisSetCalls = [];
    savedAccounts = [];
    createdAccounts = [];
    signCounter = 0;
    dbAccount = {
      email: 'landlord@a.com',
      password: 'bcrypt-hash',
      firstname: 'Jane'
    };
    bcryptCompare.mockResolvedValue(true);
    jest.clearAllMocks();
  });

  it('issues an access token and a refresh cookie with an expiring entry', async () => {
    const res = await signin({ email: 'landlord@a.com', password: 'pwd' });

    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeDefined();
    expect(res.headers['set-cookie'].join(';')).toContain('refreshToken=');
    // the refresh entry expires with the token instead of living forever
    expect(redisSetCalls[0].options).toEqual({ EX: 600 });
  });

  it('answers wrong password and unknown email identically', async () => {
    bcryptCompare.mockResolvedValue(false);
    const wrongPassword = await signin({
      email: 'landlord@a.com',
      password: 'bad'
    });

    const unknownEmail = await signin({
      email: 'nobody@a.com',
      password: 'bad'
    });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    // no account enumeration through the error message
    expect(unknownEmail.body).toEqual(wrongPassword.body);
  });
});

describe('refresh token rotation', () => {
  beforeEach(() => {
    redisStore = new Map();
    redisSetCalls = [];
    signCounter = 0;
    jest.clearAllMocks();
  });

  it('rotates the refresh token and revokes the previous one', async () => {
    redisStore.set('old-refresh', 'old-access');

    const res = await request(app)
      .post('/refreshtoken')
      .set('Cookie', 'refreshToken=old-refresh');

    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeDefined();
    expect(redisStore.has('old-refresh')).toBe(false);
    expect(redisSetCalls[0].options).toEqual({ EX: 600 });
  });

  it('rejects an unknown or missing refresh token', async () => {
    const unknown = await request(app)
      .post('/refreshtoken')
      .set('Cookie', 'refreshToken=revoked');
    expect(unknown.status).toBe(403);

    const missing = await request(app).post('/refreshtoken');
    expect(missing.status).toBe(403);
  });

  it('revokes the token on signout', async () => {
    redisStore.set('live-refresh', 'live-access');

    const res = await request(app)
      .delete('/signout')
      .set('Cookie', 'refreshToken=live-refresh');

    expect(res.status).toBe(204);
    expect(redisStore.has('live-refresh')).toBe(false);
  });
});

describe('password reset', () => {
  beforeEach(() => {
    redisStore = new Map();
    redisSetCalls = [];
    savedAccounts = [];
    signCounter = 0;
    dbAccount = {
      email: 'landlord@a.com',
      password: 'bcrypt-hash',
      save: jest.fn(async function () {
        savedAccounts.push({ ...this });
        return this;
      })
    };
    jest.clearAllMocks();
  });

  it('stores an expiring reset token and sends the email', async () => {
    const res = await request(app)
      .post('/forgotpassword')
      .send({ email: 'landlord@a.com' });

    expect(res.status).toBe(204);
    expect(redisSetCalls[0].options).toEqual({ EX: 60 * 60 });
    expect(axiosPost).toHaveBeenCalled();
  });

  it('answers 204 without sending anything for an unknown email', async () => {
    const res = await request(app)
      .post('/forgotpassword')
      .send({ email: 'nobody@a.com' });

    expect(res.status).toBe(204);
    expect(axiosPost).not.toHaveBeenCalled();
  });

  // the policy is checked before the reset token is consumed: a rejected
  // password must not burn the reset link
  it('rejects a weak password and keeps the reset token usable', async () => {
    redisStore.set('reset-token', 'landlord@a.com');

    const res = await request(app)
      .patch('/resetpassword')
      .send({ resetToken: 'reset-token', password: 'weakpass' });

    expect(res.status).toBe(400);
    expect(savedAccounts).toHaveLength(0);
    expect(redisStore.has('reset-token')).toBe(true);
  });

  it('consumes the reset token on use', async () => {
    redisStore.set('reset-token', 'landlord@a.com');

    const res = await request(app)
      .patch('/resetpassword')
      .send({ resetToken: 'reset-token', password: 'New-passw0rd' });

    expect(res.status).toBe(200);
    expect(savedAccounts[0].password).toEqual('New-passw0rd');
    expect(redisStore.has('reset-token')).toBe(false);

    // a second use of the same token is rejected
    const replay = await request(app)
      .patch('/resetpassword')
      .send({ resetToken: 'reset-token', password: 'Other-passw0rd' });
    expect(replay.status).toBe(403);
  });
});

describe('sign up', () => {
  beforeEach(() => {
    redisStore = new Map();
    createdAccounts = [];
    dbAccount = { email: 'landlord@a.com', password: 'bcrypt-hash' };
    jest.clearAllMocks();
  });

  it('answers 201 for an existing account without creating it', async () => {
    const res = await request(app).post('/signup').send({
      firstname: 'Jane',
      lastname: 'Doe',
      email: 'landlord@a.com',
      password: 'Str0ng-pass'
    });

    // no account enumeration through the status code
    expect(res.status).toBe(201);
    expect(createdAccounts).toHaveLength(0);
  });

  // regression: any non-empty password was accepted
  it('rejects a weak password without creating the account', async () => {
    for (const password of [
      'short1A',
      'alllowercase1',
      'ALLUPPERCASE1',
      'NoDigitsHere'
    ]) {
      const res = await request(app).post('/signup').send({
        firstname: 'John',
        lastname: 'Doe',
        email: 'new@a.com',
        password
      });
      expect(res.status).toBe(400);
    }
    expect(createdAccounts).toHaveLength(0);
  });

  it('creates a new account', async () => {
    const res = await request(app).post('/signup').send({
      firstname: 'John',
      lastname: 'Doe',
      email: 'new@a.com',
      password: 'Str0ng-pass'
    });

    expect(res.status).toBe(201);
    expect(createdAccounts[0].email).toEqual('new@a.com');
  });
});
