/* eslint-env node, mocha */
import { jest } from '@jest/globals';

let savedRealm;

const cryptoMock = {
  encrypt: jest.fn((value) => `enc(${value})`),
  decrypt: jest.fn()
};

// `new Collections.Realm(body)` keeps the body's fields on the instance (the
// manager reads name/members/currency/locale/thirdParties and saves it).
class FakeRealm {
  constructor(doc) {
    Object.assign(this, doc);
  }
  save() {
    savedRealm = this;
    return Promise.resolve(this);
  }
}

jest.unstable_mockModule('@bayle/common', () => ({
  Collections: { Realm: FakeRealm },
  Crypto: cryptoMock,
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
  },
  ServiceError: class ServiceError extends Error {
    constructor(message, status) {
      super(message);
      this.statusCode = status;
    }
  }
}));

const { add, one, all } = await import('../../managers/realmmanager.js');

const validBody = (extra) => ({
  name: 'New Org',
  locale: 'en',
  currency: 'EUR',
  members: [{ email: 'owner@a.com', role: 'administrator' }],
  applications: [],
  ...extra
});

const makeRes = () => ({ json: jest.fn(), sendStatus: jest.fn() });

describe('realm creation', () => {
  beforeEach(() => {
    savedRealm = undefined;
    jest.clearAllMocks();
  });

  it('encrypts every third-party secret and masks them in the response', async () => {
    const res = makeRes();
    const req = {
      realms: [],
      body: validBody({
        thirdParties: {
          gmail: { appPassword: 'gmail-pwd' },
          smtp: { password: 'smtp-pwd' },
          mailgun: { apiKey: 'mg-key' },
          b2: { keyId: 'b2-id', applicationKey: 'b2-key' }
        }
      })
    };

    await add(req, res);

    // each plaintext secret is encrypted before being persisted (the saved
    // instance is then masked in place by _escapeSecrets, so assert the
    // encryption calls rather than the post-mask instance)
    expect(savedRealm).toBeDefined();
    expect(cryptoMock.encrypt.mock.calls.map(([arg]) => arg).sort()).toEqual(
      ['b2-id', 'b2-key', 'gmail-pwd', 'mg-key', 'smtp-pwd'].sort()
    );
    // the response never carries the secrets
    const [responseRealm] = res.json.mock.calls[0];
    expect(responseRealm.thirdParties.gmail.appPassword).toEqual('**********');
    expect(responseRealm.thirdParties.smtp.password).toEqual('**********');
    expect(responseRealm.thirdParties.mailgun.apiKey).toEqual('**********');
    expect(responseRealm.thirdParties.b2.keyId).toEqual('**********');
    expect(responseRealm.thirdParties.b2.applicationKey).toEqual('**********');
  });

  it('creates a realm with no third parties', async () => {
    const res = makeRes();

    await add({ realms: [], body: validBody() }, res);

    expect(savedRealm.name).toEqual('New Org');
    expect(cryptoMock.encrypt).not.toHaveBeenCalled();
  });

  it('rejects a realm missing required fields', async () => {
    const res = makeRes();

    await expect(
      add({ realms: [], body: validBody({ currency: undefined }) }, res)
    ).rejects.toThrow('missing fields');
  });

  it('rejects a realm with no administrator member', async () => {
    const res = makeRes();

    await expect(
      add(
        {
          realms: [],
          body: validBody({ members: [{ email: 'x@a.com', role: 'renter' }] })
        },
        res
      )
    ).rejects.toThrow('missing fields');
  });

  it('rejects a name already taken by another realm', async () => {
    const res = makeRes();

    await expect(
      add({ realms: [{ name: 'New Org' }], body: validBody() }, res)
    ).rejects.toThrow('landlord name already taken');
  });
});

describe('realm reads', () => {
  const realms = [
    {
      _id: 'realm-a',
      name: 'Org A',
      applications: [{ clientId: 'app-1', clientSecret: 'hash' }],
      thirdParties: { smtp: { password: 'enc(secret)' } }
    },
    { _id: 'realm-b', name: 'Org B', applications: [], thirdParties: {} }
  ];

  it('returns one realm by id with its secrets masked', () => {
    const res = makeRes();

    one({ realms, params: { id: 'realm-a' } }, res);

    const [realm] = res.json.mock.calls[0];
    expect(realm._id).toEqual('realm-a');
    expect(realm.thirdParties.smtp.password).toEqual('**********');
    expect(realm.applications[0].clientSecret).toEqual('**********');
  });

  it('rejects a missing id', () => {
    expect(() => one({ realms, params: {} }, makeRes())).toThrow(
      'missing fields'
    );
  });

  it('rejects a realm the user does not belong to', () => {
    expect(() => one({ realms, params: { id: 'realm-z' } }, makeRes())).toThrow(
      'landlord not found'
    );
  });

  it('returns every realm of the user with secrets masked', () => {
    const res = makeRes();

    all({ realms }, res);

    const [list] = res.json.mock.calls[0];
    expect(list).toHaveLength(2);
    expect(list[0].applications[0].clientSecret).toEqual('**********');
  });
});
