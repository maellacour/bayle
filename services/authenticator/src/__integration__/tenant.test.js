import { cookieOf, startAuthenticator, uniqueEmail } from './harness.js';
import { Collections } from '@bayle/common';
import request from 'supertest';

let auth;

beforeAll(async () => {
  auth = await startAuthenticator();
});

afterAll(() => auth.stop());

// a tenant of some organization, reachable at `email`
async function newTenant(name = 'tenant') {
  const email = uniqueEmail(name);
  await Collections.Tenant.create({
    realmId: '64b7f0c2a1b2c3d4e5f60001',
    name,
    contacts: [{ contact: name, email }]
  });
  return email;
}

const askCode = (email) =>
  request(auth.app).post('/tenant/signin').send({ email });
const redeem = (email, otp) =>
  request(auth.app).get('/tenant/signedin').query({ email, otp });
const session = (sessionToken) =>
  request(auth.app)
    .get('/tenant/session')
    .set('cookie', `sessionToken=${sessionToken}`);

// the codes the emailer was asked to send to `email`, oldest first
const codesSentTo = (email) =>
  auth.sent
    .filter(
      ({ templateName, recordId }) =>
        templateName === 'otp' && recordId === email
    )
    .map(({ params }) => params.otp);

const wrongCode = (otp) => String((Number(otp) + 1) % 1000000).padStart(6, '0');

describe('tenant sign in with a one-time code', () => {
  it('emails a code that opens a session, once', async () => {
    const email = await newTenant();

    expect((await askCode(email)).status).toBe(204);
    const [otp] = codesSentTo(email);
    expect(otp).toMatch(/^\d{6}$/);

    const signedIn = await redeem(email, otp);
    expect(signedIn.status).toBe(204);
    const sessionToken = cookieOf(signedIn, 'sessionToken');
    expect((await session(sessionToken)).body).toEqual({ email });

    expect((await redeem(email, otp)).status).toBe(401);
  });

  it('answers the same for an unknown email, and sends nothing', async () => {
    const email = uniqueEmail('nobody');

    expect((await askCode(email)).status).toBe(204);
    expect(codesSentTo(email)).toEqual([]);
  });

  it('binds the code to the email it was sent to', async () => {
    const alice = await newTenant('alice');
    const mallory = await newTenant('mallory');
    await askCode(alice);
    await askCode(mallory);
    const [aliceCode] = codesSentTo(alice);

    expect((await redeem(mallory, aliceCode)).status).toBe(401);
    expect((await redeem(alice, aliceCode)).status).toBe(204);
  });

  it('revokes the code after five wrong attempts', async () => {
    const email = await newTenant();
    await askCode(email);
    const [otp] = codesSentTo(email);

    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await redeem(email, wrongCode(otp))).status).toBe(401);
    }

    expect((await redeem(email, otp)).status).toBe(401);
  });

  it('keeps only the last code asked for', async () => {
    const email = await newTenant();
    await askCode(email);
    await askCode(email);
    const [first, last] = codesSentTo(email);

    if (first !== last) {
      expect((await redeem(email, first)).status).toBe(401);
    }
    expect((await redeem(email, last)).status).toBe(204);
  });

  it('ends the session on sign out', async () => {
    const email = await newTenant();
    await askCode(email);
    const sessionToken = cookieOf(
      await redeem(email, codesSentTo(email)[0]),
      'sessionToken'
    );

    const res = await request(auth.app)
      .delete('/tenant/signout')
      .set('cookie', `sessionToken=${sessionToken}`);

    expect(res.status).toBe(204);
    expect((await session(sessionToken)).status).toBe(401);
  });
});
