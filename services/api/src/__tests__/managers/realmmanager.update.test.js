/* eslint-env node, mocha */
import { jest } from '@jest/globals';

let previousRealm;
let savedRealmResponse;

const cryptoMock = {
  encrypt: jest.fn((value) => `enc(${value})`),
  decrypt: jest.fn()
};

jest.unstable_mockModule('@bayle/common', () => ({
  Collections: {
    Realm: { findOne: jest.fn(async () => previousRealm) },
    Account: {
      find: jest.fn(() => ({
        lean: async () => [
          { email: 'landlord@a.com', firstname: 'Jane', lastname: 'Doe' }
        ]
      }))
    }
  },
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
      this.status = status;
    }
  }
}));

const { update } = await import('../../managers/realmmanager.js');

const members = [{ email: 'landlord@a.com', role: 'administrator' }];

const makeReq = (bodyExtra) => ({
  realm: { _id: 'realm-a', name: 'Org', applications: [] },
  realms: [],
  user: { role: 'administrator' },
  body: {
    _id: 'realm-a',
    name: 'Org',
    locale: 'en',
    currency: 'EUR',
    members,
    applications: [],
    ...bodyExtra
  }
});

const makeRes = () => ({ json: jest.fn() });

describe('realm update third-party secrets', () => {
  beforeEach(() => {
    savedRealmResponse = {
      thirdParties: { smtp: { password: 'enc(whatever)' } },
      applications: [{ clientId: 'app-1', clientSecret: 'stored-hash' }]
    };
    previousRealm = {
      toObject: () => ({
        _id: 'realm-a',
        name: 'Org',
        members,
        applications: [],
        thirdParties: { smtp: { password: 'enc(previous-secret)' } }
      }),
      thirdParties: { smtp: { password: 'enc(previous-secret)' }, gmail: {} },
      set: jest.fn(),
      save: jest.fn(async () => savedRealmResponse)
    };
    jest.clearAllMocks();
  });

  it('encrypts an updated smtp password before storing it', async () => {
    await update(
      makeReq({
        thirdParties: {
          smtp: {
            selected: true,
            password: 'new-secret',
            passwordUpdated: true
          }
        }
      }),
      makeRes()
    );

    expect(cryptoMock.encrypt).toHaveBeenCalledWith('new-secret');
    const [storedRealm] = previousRealm.set.mock.calls[0];
    expect(storedRealm.thirdParties.smtp.password).toEqual('enc(new-secret)');
  });

  it('keeps the stored password when it was not changed', async () => {
    await update(
      makeReq({
        thirdParties: {
          smtp: {
            selected: true,
            password: '**********',
            passwordUpdated: false
          }
        }
      }),
      makeRes()
    );

    expect(cryptoMock.encrypt).not.toHaveBeenCalled();
    const [storedRealm] = previousRealm.set.mock.calls[0];
    expect(storedRealm.thirdParties.smtp.password).toEqual(
      'enc(previous-secret)'
    );
  });

  it('never returns stored secrets to the client', async () => {
    const res = makeRes();

    await update(makeReq({}), res);

    const [responseRealm] = res.json.mock.calls[0];
    expect(responseRealm.thirdParties.smtp.password).toEqual('**********');
    expect(responseRealm.applications[0].clientSecret).toEqual('**********');
  });

  // regression guard: application credentials can be created or deleted,
  // never mutated - a tampered clientSecret must not replace the stored one
  it('ignores updates to existing application credentials', async () => {
    const req = makeReq({
      applications: [
        { clientId: 'app-1', clientSecret: 'TAMPERED', role: 'administrator' },
        { clientId: 'app-2', clientSecret: 'fresh', role: 'renter' }
      ]
    });
    req.realm.applications = [
      { clientId: 'app-1', clientSecret: 'original-hash', role: 'renter' }
    ];

    await update(req, makeRes());

    const [storedRealm] = previousRealm.set.mock.calls[0];
    expect(storedRealm.applications).toEqual([
      { clientId: 'app-1', clientSecret: 'original-hash', role: 'renter' },
      { clientId: 'app-2', clientSecret: 'fresh', role: 'renter' }
    ]);
  });

  it('encrypts changed gmail, mailgun and b2 secrets and keeps unchanged ones', async () => {
    previousRealm = {
      toObject: () => ({
        _id: 'realm-a',
        name: 'Org',
        members,
        applications: [],
        thirdParties: {}
      }),
      thirdParties: {
        gmail: { appPassword: 'enc(old-gmail)' },
        mailgun: { apiKey: 'enc(old-mg)' },
        b2: { keyId: 'enc(old-id)', applicationKey: 'enc(old-key)' }
      },
      set: jest.fn(),
      save: jest.fn(async () => ({ thirdParties: {}, applications: [] }))
    };

    await update(
      makeReq({
        thirdParties: {
          gmail: { appPassword: 'new-gmail', appPasswordUpdated: true },
          mailgun: { apiKey: 'enc(old-mg)', apiKeyUpdated: false },
          b2: {
            keyId: 'new-id',
            keyIdUpdated: true,
            applicationKey: 'enc(old-key)',
            applicationKeyUpdated: false
          }
        }
      }),
      makeRes()
    );

    const [storedRealm] = previousRealm.set.mock.calls[0];
    expect(storedRealm.thirdParties.gmail.appPassword).toEqual(
      'enc(new-gmail)'
    );
    expect(storedRealm.thirdParties.mailgun.apiKey).toEqual('enc(old-mg)');
    expect(storedRealm.thirdParties.b2.keyId).toEqual('enc(new-id)');
    expect(storedRealm.thirdParties.b2.applicationKey).toEqual('enc(old-key)');
  });

  it('stamps members with their account name and registration status', async () => {
    const req = makeReq({
      members: [
        { email: 'landlord@a.com', role: 'administrator' },
        { email: 'invited@a.com', role: 'renter' }
      ]
    });

    await update(req, makeRes());

    const [storedRealm] = previousRealm.set.mock.calls[0];
    // landlord@a.com has an account (mocked Account.find), invited@a.com does not
    expect(storedRealm.members).toEqual([
      {
        email: 'landlord@a.com',
        role: 'administrator',
        name: 'Jane Doe',
        registered: true
      },
      { email: 'invited@a.com', role: 'renter', name: '', registered: false }
    ]);
  });
});
