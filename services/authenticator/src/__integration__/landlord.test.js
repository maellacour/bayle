import {
  cookieOf,
  SECRETS,
  startAuthenticator,
  uniqueEmail
} from './harness.js';
import { Collections } from '@bayle/common';
import jwt from 'jsonwebtoken';
import request from 'supertest';

let auth;

beforeAll(async () => {
  auth = await startAuthenticator();
});

afterAll(() => auth.stop());

const PASSWORD = 'Str0ngPassword';

const signup = (body) => request(auth.app).post('/landlord/signup').send(body);
const signin = (body) => request(auth.app).post('/landlord/signin').send(body);
const refresh = (refreshToken) =>
  request(auth.app)
    .post('/landlord/refreshtoken')
    .set('cookie', `refreshToken=${refreshToken}`);

async function newAccount(name = 'landlord') {
  const email = uniqueEmail(name);
  await signup({
    firstname: 'Ada',
    lastname: 'Lovelace',
    email,
    password: PASSWORD
  });
  return email;
}

describe('landlord sign up', () => {
  it('creates an account with a hashed password', async () => {
    const email = uniqueEmail('signup');

    const res = await signup({
      firstname: 'Ada',
      lastname: 'Lovelace',
      email,
      password: PASSWORD
    });

    expect(res.status).toBe(201);
    const account = await Collections.Account.findOne({ email }).lean();
    expect(account.password).not.toBe(PASSWORD);
    expect(account.password).toMatch(/^\$2[aby]\$/);
  });

  it('refuses a weak password', async () => {
    const res = await signup({
      firstname: 'Ada',
      lastname: 'Lovelace',
      email: uniqueEmail('weak'),
      password: 'password'
    });

    expect(res.status).toBe(400);
  });

  it('answers the same for an email already registered', async () => {
    const email = await newAccount();

    const res = await signup({
      firstname: 'Eve',
      lastname: 'Intruder',
      email,
      password: 'An0therPassword'
    });

    // no account enumeration, and the account is left untouched
    expect(res.status).toBe(201);
    expect(await Collections.Account.countDocuments({ email })).toBe(1);
    expect((await signin({ email, password: PASSWORD })).status).toBe(200);
  });
});

describe('landlord sign in', () => {
  it('returns an access token and sets an httpOnly refresh cookie', async () => {
    const email = await newAccount();

    const res = await signin({ email, password: PASSWORD });

    expect(res.status).toBe(200);
    const payload = jwt.verify(
      res.body.accessToken,
      SECRETS.ACCESS_TOKEN_SECRET
    );
    expect(payload.account).toMatchObject({ email });
    expect(payload.account.password).toBeUndefined();
    const cookie = res.headers['set-cookie'].find((c) =>
      c.startsWith('refreshToken=')
    );
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
  });

  it('answers the same for a wrong password and an unknown email', async () => {
    const email = await newAccount();

    const wrongPassword = await signin({ email, password: 'Wr0ngPassword' });
    const unknownEmail = await signin({
      email: uniqueEmail('nobody'),
      password: PASSWORD
    });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(cookieOf(wrongPassword, 'refreshToken')).toBeUndefined();
  });
});

describe('refresh tokens', () => {
  it('rotates the refresh token: the previous one stops working', async () => {
    const email = await newAccount();
    const first = cookieOf(
      await signin({ email, password: PASSWORD }),
      'refreshToken'
    );
    // tokens are signed with a one-second clock: wait so the rotated token
    // differs from the first
    await new Promise((resolve) => setTimeout(resolve, 1100));

    const rotated = await refresh(first);

    expect(rotated.status).toBe(200);
    expect(rotated.body.accessToken).toBeTruthy();
    const second = cookieOf(rotated, 'refreshToken');
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    expect((await refresh(first)).status).toBe(403);
    expect((await refresh(second)).status).toBe(200);
  });

  it('refuses a refresh token signed with another secret', async () => {
    const forged = jwt.sign({ account: { email: 'x@example.com' } }, 'other');

    expect((await refresh(forged)).status).toBe(403);
  });

  it('revokes the refresh token on sign out', async () => {
    const email = await newAccount();
    const token = cookieOf(
      await signin({ email, password: PASSWORD }),
      'refreshToken'
    );

    const res = await request(auth.app)
      .delete('/landlord/signout')
      .set('cookie', `refreshToken=${token}`);

    expect(res.status).toBe(204);
    expect((await refresh(token)).status).toBe(403);
  });
});

describe('password reset', () => {
  const resetLinkToken = (email) =>
    auth.sent.find(
      ({ templateName, recordId }) =>
        templateName === 'reset_password' && recordId === email
    )?.params.token;

  it('emails a single-use reset token', async () => {
    const email = await newAccount();

    const asked = await request(auth.app)
      .post('/landlord/forgotpassword')
      .send({ email });
    expect(asked.status).toBe(204);
    const token = resetLinkToken(email);
    expect(token).toBeTruthy();

    const reset = await request(auth.app)
      .patch('/landlord/resetpassword')
      .send({ resetToken: token, password: 'N3wPassword' });
    expect(reset.status).toBe(200);
    expect((await signin({ email, password: 'N3wPassword' })).status).toBe(200);
    expect((await signin({ email, password: PASSWORD })).status).toBe(401);

    const reused = await request(auth.app)
      .patch('/landlord/resetpassword')
      .send({ resetToken: token, password: 'Th1rdPassword' });
    expect(reused.status).toBe(403);
  });

  it('sends nothing for an unknown email, and answers the same', async () => {
    const email = uniqueEmail('nobody');

    const res = await request(auth.app)
      .post('/landlord/forgotpassword')
      .send({ email });

    expect(res.status).toBe(204);
    expect(resetLinkToken(email)).toBeUndefined();
  });
});
