import { jest } from '@jest/globals';

let dbAccount;
let dbTenant;

// Collections.Tenant.findOne(...).populate(...) ... awaited
const tenantQuery = () => {
  const query = {
    populate: () => query,
    then: (resolve, reject) => Promise.resolve(dbTenant).then(resolve, reject)
  };
  return query;
};

jest.unstable_mockModule('@bayle/common', () => ({
  Collections: {
    Account: { findOne: async () => dbAccount },
    Tenant: { findOne: () => tenantQuery() }
  }
}));

const EmailData = await import('../emaildata.js');

describe('emaildata dispatcher', () => {
  it('returns no data for a template without a data module', async () => {
    const data = await EmailData.build('unknown_template', 'record-1', {});

    expect(data).toEqual({});
  });
});

describe('otp email data', () => {
  it('resolves the landlord owning the tenant contact email', async () => {
    dbTenant = {
      realmId: { toObject: () => ({ name: 'Our Organization' }) }
    };

    const data = await EmailData.build('otp', 'tenant@example.com', {
      otp: '123456'
    });

    expect(data).toEqual({
      landlord: { name: 'Our Organization' },
      otp: '123456',
      useAppEmailService: true
    });
  });

  it('fails when the email is not a tenant contact', async () => {
    dbTenant = null;

    await expect(
      EmailData.build('otp', 'unknown@example.com', { otp: '123456' })
    ).rejects.toThrow('email not found as tenant contact');
  });
});

describe('reset password email data', () => {
  it('resolves the account first name and keeps the token', async () => {
    dbAccount = {
      toObject: () => ({ firstname: 'Jane', lastname: 'Doe' })
    };

    const data = await EmailData.build('reset_password', 'jane@example.com', {
      token: 'reset-token'
    });

    expect(data).toEqual({
      firstname: 'Jane',
      token: 'reset-token',
      useAppEmailService: true
    });
  });

  it('fails when no account matches the email', async () => {
    dbAccount = null;

    await expect(
      EmailData.build('reset_password', 'unknown@example.com', { token: 't' })
    ).rejects.toThrow('user not found');
  });
});
