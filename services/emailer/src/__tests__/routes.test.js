import express from 'express';
import { jest } from '@jest/globals';
import request from 'supertest';

const emailerSend = jest.fn(async () => [{ email: 'tenant@x.com' }]);
const emailerStatus = jest.fn(async () => []);

jest.unstable_mockModule('../emailer.js', () => ({
  send: emailerSend,
  status: emailerStatus
}));

jest.unstable_mockModule('@bayle/common', () => ({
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
    checkOrganization: () => (req, res, next) => {
      req.realm = { _id: 'realm-1', locale: 'en', currency: 'EUR' };
      next();
    },
    notRoles: () => (req, res, next) => next()
  },
  Service: {
    getInstance: () => ({
      envConfig: { getValues: () => ({ ACCESS_TOKEN_SECRET: 'secret' }) }
    })
  },
  ServiceError: class ServiceError extends Error {
    constructor(message, status) {
      super(message);
      this.status = status;
    }
  }
}));

const { default: routes } = await import('../routes.js');

const app = express();
app.use(express.json());
app.use(routes());
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) =>
  res.status(err.status || 500).json({ error: err.message })
);

describe('emailer routes template allow-list', () => {
  beforeEach(() => {
    emailerSend.mockClear();
    emailerStatus.mockClear();
  });

  it('rejects templates outside the rent allow-list on the generic route', async () => {
    const res = await request(app)
      .post('/emailer')
      .send({ templateName: 'reset_password', recordId: 'x', params: {} });

    expect(res.status).toBe(404);
    expect(emailerSend).not.toHaveBeenCalled();
  });

  it('sends an allowed rent template', async () => {
    const res = await request(app)
      .post('/emailer')
      .send({ templateName: 'invoice', recordId: 't1', params: { term: 1 } });

    expect(res.status).toBe(200);
    expect(emailerSend).toHaveBeenCalledWith(
      undefined, // no authorization header in this test
      'en',
      'EUR',
      'realm-1',
      'invoice',
      't1',
      { term: 1 }
    );
  });

  it('only allows the matching template on the dedicated routes', async () => {
    const wrong = await request(app)
      .post('/emailer/resetpassword')
      .send({ templateName: 'invoice', recordId: 'x', params: {} });
    expect(wrong.status).toBe(404);

    const right = await request(app)
      .post('/emailer/resetpassword')
      .send({ templateName: 'reset_password', recordId: 'x', params: {} });
    expect(right.status).toBe(200);
  });

  it('queries the status log for the caller organization', async () => {
    const res = await request(app).get('/emailer/status/2024010100');

    expect(res.status).toBe(200);
    expect(emailerStatus).toHaveBeenCalledWith(
      'realm-1',
      null,
      2024010100,
      null
    );
  });
});
