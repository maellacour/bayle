/* eslint-env node, mocha */
// needAccessToken against the real jsonwebtoken (middlewares.test.js mocks
// it to control the decoded payload): these cases check the signature,
// expiry and algorithm handling the API relies on.
import { jest } from '@jest/globals';
import jwt from 'jsonwebtoken';

const { needAccessToken } = await import('../../../dist/utils/middlewares.js');

const SECRET = 'access-token-secret';

const run = (token) => {
  const req = { headers: { authorization: `Bearer ${token}` }, cookies: {} };
  const res = { sendStatus: jest.fn() };
  const next = jest.fn();
  needAccessToken(SECRET)(req, res, next);
  return { req, res, next };
};

describe('needAccessToken with real tokens', () => {
  it('accepts a token signed with the secret', () => {
    const token = jwt.sign(
      { account: { email: 'landlord@a.com', role: 'administrator' } },
      SECRET,
      { expiresIn: '30s' }
    );

    const { req, next, res } = run(token);

    expect(next).toHaveBeenCalled();
    expect(res.sendStatus).not.toHaveBeenCalled();
    expect(req.user).toEqual({
      type: 'user',
      email: 'landlord@a.com',
      role: 'administrator'
    });
  });

  it('rejects a token signed with another secret', () => {
    const token = jwt.sign({ account: { email: 'x@a.com' } }, 'other-secret');

    const { res, next } = run(token);

    expect(res.sendStatus).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects an expired token', () => {
    const token = jwt.sign(
      {
        account: { email: 'x@a.com' },
        exp: Math.floor(Date.now() / 1000) - 60
      },
      SECRET
    );

    expect(run(token).res.sendStatus).toHaveBeenCalledWith(401);
  });

  // an unsigned token must never pass, whatever its claims
  it('rejects an unsigned (alg none) token', () => {
    const encode = (part) =>
      Buffer.from(JSON.stringify(part)).toString('base64url');
    const token = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
      account: { email: 'attacker@a.com', role: 'administrator' }
    })}.`;

    const { res, next } = run(token);

    expect(res.sendStatus).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a tampered payload', () => {
    const [header, , signature] = jwt
      .sign({ account: { email: 'x@a.com', role: 'renter' } }, SECRET)
      .split('.');
    const forged = Buffer.from(
      JSON.stringify({ account: { email: 'x@a.com', role: 'administrator' } })
    ).toString('base64url');

    expect(
      run(`${header}.${forged}.${signature}`).res.sendStatus
    ).toHaveBeenCalledWith(401);
  });
});
