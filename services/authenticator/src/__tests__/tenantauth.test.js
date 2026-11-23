import express from 'express';
import { jest } from '@jest/globals';
import request from 'supertest';

let redisStore;
let redisSetCalls;
let dbTenants;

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

jest.unstable_mockModule('@bayle/common', () => ({
  Collections: { Tenant: { find: async () => dbTenants } },
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
  },
  Middlewares: {
    asyncWrapper: (handler) => (req, res, next) =>
      handler(req, res, next).catch(next)
  },
  Service: {
    getInstance: () => ({
      envConfig: {
        getValues: () => ({
          EMAILER_URL: 'http://emailer',
          ACCESS_TOKEN_SECRET: 'access-token-secret',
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

jest.unstable_mockModule('axios', () => ({
  default: { post: jest.fn(async () => ({ status: 200 })) }
}));

// token contents are not what is under test here (signature, expiry and
// algorithm checks run against the real library in common's accesstoken tests)
jest.unstable_mockModule('jsonwebtoken', () => ({
  default: {
    sign: jest.fn(() => 'signed-session-token'),
    verify: jest.fn(() => ({ account: {} }))
  }
}));

const { default: tenantRouter } = await import('../routes/tenant.js');

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  req.rawLocale = { code: 'en' };
  req.cookies = Object.fromEntries(
    (req.headers.cookie || '')
      .split(';')
      .filter(Boolean)
      .map((cookie) => cookie.trim().split('='))
  );
  next();
});
app.use(tenantRouter());
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) =>
  res.status(err.status || 500).json({ error: err.message })
);

const OTP_KEY = 'otp:tenant@example.com';
const signin = () =>
  request(app).post('/signin').send({ email: 'Tenant@Example.com' });
const storedOtp = () => JSON.parse(redisStore.get(OTP_KEY));
const signedin = (otp, email = 'tenant@example.com') =>
  request(app).get('/signedin').query({ otp, email });
const wrongOtp = (otp) => (otp === '000000' ? '111111' : '000000');

describe('tenant OTP sign in', () => {
  beforeEach(() => {
    redisStore = new Map();
    redisSetCalls = [];
    dbTenants = [{ _id: 'tenant-1' }];
    jest.clearAllMocks();
  });

  it('stores a pending OTP under the email with an expiry', async () => {
    const res = await signin();

    expect(res.status).toBe(204);
    const call = redisSetCalls.find(({ key }) => key === OTP_KEY);
    expect(call.options).toEqual({ EX: 300 });
    const payload = storedOtp();
    expect(payload.otp).toMatch(/^\d{6}$/);
    expect(payload.remainingAttempts).toBe(5);
  });

  it('issues one pending OTP per email, replacing the previous one', async () => {
    await signin();
    await signin();

    const otpKeys = [...redisStore.keys()].filter((key) =>
      key.startsWith('otp:')
    );
    expect(otpKeys).toEqual([OTP_KEY]);
  });

  it('signs in with the matching email and otp, cookie only', async () => {
    await signin();
    const { otp } = storedOtp();

    const res = await signedin(otp);

    expect(res.status).toBe(204);
    expect(res.headers['set-cookie'].join(';')).toContain('sessionToken=');
    // the session token must not be exposed in the response body
    expect(res.text || '').not.toContain('sessionToken');
    expect(redisStore.has(OTP_KEY)).toBe(false);
    const sessionCall = redisSetCalls.find(
      ({ key }) => !key.startsWith('otp:')
    );
    expect(sessionCall.options).toEqual({ EX: 30 * 60 });
  });

  // regression: the OTP used to be the redis key itself, redeemable with no
  // email binding - any guessed code signed the attacker in
  it('rejects an otp redeemed for another email', async () => {
    await signin();
    const { otp } = storedOtp();

    const res = await signedin(otp, 'victim@example.com');

    expect(res.status).toBe(401);
    expect(redisStore.has(OTP_KEY)).toBe(true);
  });

  it('requires both the email and the otp', async () => {
    await signin();
    const { otp } = storedOtp();

    const res = await request(app).get('/signedin').query({ otp });

    expect(res.status).toBe(401);
  });

  it('burns an attempt on a wrong otp, keeping the expiry', async () => {
    await signin();
    const { otp } = storedOtp();

    const res = await signedin(wrongOtp(otp));

    expect(res.status).toBe(401);
    expect(storedOtp().remainingAttempts).toBe(4);
    expect(redisSetCalls.at(-1).options).toEqual({ KEEPTTL: true });
  });

  // regression: a 6-digit code with no attempt cap was brute-forceable
  it('invalidates the otp after too many wrong attempts', async () => {
    await signin();
    const { otp } = storedOtp();

    for (let i = 0; i < 5; i++) {
      await signedin(wrongOtp(otp));
    }

    expect(redisStore.has(OTP_KEY)).toBe(false);
    const res = await signedin(otp);
    expect(res.status).toBe(401);
  });

  it('rejects and removes an expired otp', async () => {
    await signin();
    const payload = storedOtp();
    redisStore.set(
      OTP_KEY,
      JSON.stringify({ ...payload, expiresAt: Date.now() - 1000 })
    );

    const res = await signedin(payload.otp);

    expect(res.status).toBe(401);
    expect(redisStore.has(OTP_KEY)).toBe(false);
  });
});

describe('tenant session check and sign out', () => {
  beforeEach(() => {
    redisStore = new Map();
    redisSetCalls = [];
    dbTenants = [{ _id: 'tenant-1' }];
    jest.clearAllMocks();
  });

  it('returns the email of a live session', async () => {
    redisStore.set('session-token', 'tenant@example.com');

    const res = await request(app)
      .get('/session')
      .set('Cookie', 'sessionToken=session-token');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ email: 'tenant@example.com' });
  });

  it('rejects a missing or revoked session', async () => {
    const missing = await request(app).get('/session');
    expect(missing.status).toBe(401);

    const revoked = await request(app)
      .get('/session')
      .set('Cookie', 'sessionToken=revoked-token');
    expect(revoked.status).toBe(401);
  });

  it('revokes the session on sign out', async () => {
    redisStore.set('session-token', 'tenant@example.com');

    const res = await request(app)
      .delete('/signout')
      .set('Cookie', 'sessionToken=session-token');

    expect(res.status).toBe(204);
    expect(redisStore.has('session-token')).toBe(false);
  });

  it('accepts a sign out without a session', async () => {
    const res = await request(app).delete('/signout');
    expect(res.status).toBe(204);
  });
});
