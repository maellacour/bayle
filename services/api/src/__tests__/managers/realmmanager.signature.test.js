/* eslint-env node, mocha */
import { jest } from '@jest/globals';

jest.unstable_mockModule('@bayle/common', () => ({
  Collections: {
    Realm: {
      findOne: jest.fn(() => {
        // sentinel: the request passed every validation before reaching the db
        throw new Error('reached the database');
      })
    }
  },
  Crypto: { encrypt: jest.fn(), decrypt: jest.fn() },
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
  },
  ServiceError: class ServiceError extends Error {
    constructor(message, status) {
      super(message);
      this.status = status;
    }
  }
}));

const { update } = await import('../../managers/realmmanager.js');

const makeReq = (signature) => ({
  realm: { _id: 'realm-a', name: 'Org' },
  user: { role: 'administrator' },
  realms: [],
  body: {
    _id: 'realm-a',
    ...(signature !== undefined ? { signature } : {})
  }
});

// regression: the signature key was stored verbatim and later joined to the
// uploads directory and read - a path traversal disclosed arbitrary files
describe('realm update signature validation', () => {
  it('rejects traversal and absolute signature keys', async () => {
    await expect(update(makeReq('../../etc/passwd'), {})).rejects.toThrow(
      'invalid signature'
    );
    await expect(update(makeReq('/etc/passwd'), {})).rejects.toThrow(
      'invalid signature'
    );
  });

  it('rejects a signature key of another organization', async () => {
    await expect(
      update(makeReq('victim-realm-b/signatures/sig.png'), {})
    ).rejects.toThrow('invalid signature');
  });

  it('accepts a key inside the organization upload folder', async () => {
    await expect(
      update(makeReq('myorg-realm-a/signatures/sig.png'), {})
    ).rejects.toThrow('reached the database');
  });

  it('accepts an absent signature', async () => {
    await expect(update(makeReq(undefined), {})).rejects.toThrow(
      'reached the database'
    );
  });

  it('still requires the administrator role and the current realm', async () => {
    const nonAdmin = makeReq(undefined);
    nonAdmin.user.role = 'renter';
    await expect(update(nonAdmin, {})).rejects.toThrow(
      'only administrator member can update the organization'
    );

    const otherRealm = makeReq(undefined);
    otherRealm.body._id = 'realm-b';
    await expect(update(otherRealm, {})).rejects.toThrow(
      'only current selected organization can be updated'
    );
  });
});
