import { jest } from '@jest/globals';

jest.unstable_mockModule('@bayle/common', () => ({
  Service: {
    getInstance: () => ({
      envConfig: { getValues: () => ({ PRODUCTION: true }) }
    })
  }
}));

const Recipients = await import('../emailparts/recipients/invoice/index.js');

const makeData = ({ members }) => ({
  tenant: {
    contacts: [
      { email: 'A@X.com' },
      { email: 'a@x.com' }, // same address, different case
      { name: 'no email contact' }
    ]
  },
  landlord: {
    thirdParties: {
      smtp: {
        selected: true,
        fromEmail: 'from@org.com',
        replyToEmail: 'reply@org.com'
      }
    },
    members
  }
});

describe('invoice email recipients', () => {
  it('deduplicates contact emails and bccs only registered members', async () => {
    const recipients = Recipients.get(
      'tenant-1',
      {},
      makeData({
        members: [
          { email: 'owner@org.com', registered: true },
          { email: 'pending@org.com', registered: false },
          { email: 'from@org.com', registered: true } // the sender itself
        ]
      })
    );

    expect(recipients).toEqual([
      {
        from: 'from@org.com',
        to: 'a@x.com',
        replyTo: 'reply@org.com',
        bcc: 'owner@org.com'
      }
    ]);
  });

  it('fails when no email delivery service is configured', () => {
    const data = makeData({ members: [] });
    data.landlord.thirdParties = {};

    expect(() => Recipients.get('tenant-1', {}, data)).toThrow(
      'landlord has not configured an email delivery service'
    );
  });

  it('fails when the tenant has no contact email', () => {
    const data = makeData({ members: [] });
    data.tenant.contacts = [{ name: 'no email' }];

    expect(() => Recipients.get('tenant-1', {}, data)).toThrow(
      'tenant has not any contact emails'
    );
  });
});
