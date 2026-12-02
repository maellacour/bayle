import { vi } from 'vitest';

let savedEmails;
let failSaves;
let sendEmailMock;
let findCalls = [];

vi.doMock('@bayle/common', () => ({
  Collections: {
    Email: class Email {
      constructor(doc) {
        this.doc = doc;
      }
      save() {
        if (failSaves) {
          return Promise.reject(new Error('db down'));
        }
        savedEmails.push(this.doc);
        return Promise.resolve(this.doc);
      }
      static find(query, projection, options) {
        findCalls.push({ query, projection, options });
        return { lean: async () => [] };
      }
    }
  },
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  },
  Service: {
    getInstance: () => ({
      envConfig: { getValues: () => ({ ALLOW_SENDING_EMAILS: true }) }
    })
  },
  ServiceError: class ServiceError extends Error {
    constructor(message, status) {
      super(message);
      this.status = status;
    }
  }
}));

vi.doMock('../emaildata.js', () => ({
  build: async () => ({ landlord: {}, tenant: {} })
}));
vi.doMock('../emailrecipients.js', () => ({
  build: async () => [{ to: 'tenant@example.com', bcc: 'landlord@example.com' }]
}));
vi.doMock('../emailattachments.js', () => ({
  build: async () => ({ attachment: [] })
}));
vi.doMock('../emailcontent.js', () => ({
  build: async () => ({ subject: 'subject', text: 'text', html: '<p></p>' })
}));
vi.doMock('../emailengine.js', () => ({
  sendEmail: (...args) => sendEmailMock(...args)
}));

const Emailer = await import('../emailer.js');

const send = () =>
  Emailer.send('Bearer token', 'en', 'EUR', 'realm-1', 'rentcall', 'tenant-1', {
    term: 2024030100
  });

describe('send email log', () => {
  beforeEach(() => {
    savedEmails = [];
    failSaves = false;
    sendEmailMock = vi
      .fn()
      .mockResolvedValue({ id: 'provider-id', message: 'ok' });
    vi.clearAllMocks();
  });

  it('records a sent email with its realm, recipients and status', async () => {
    const results = await send();

    expect(savedEmails).toHaveLength(1);
    expect(savedEmails[0]).toMatchObject({
      realmId: 'realm-1',
      templateName: 'rentcall',
      recordId: 'tenant-1',
      params: { term: 2024030100 },
      sentTo: 'tenant@example.com',
      sentBcc: 'landlord@example.com',
      status: 'sent',
      emailId: 'provider-id'
    });
    expect(results).toHaveLength(1);
    expect(results[0].email).toEqual('tenant@example.com');
  });

  // regression: a failed send left no trace at all in the email log
  it('records a failed email with the error and rethrows', async () => {
    sendEmailMock = vi.fn().mockRejectedValue(new Error('smtp down'));

    await expect(send()).rejects.toThrow('smtp down');

    expect(savedEmails).toHaveLength(1);
    expect(savedEmails[0]).toMatchObject({
      realmId: 'realm-1',
      sentTo: 'tenant@example.com',
      status: 'failed'
    });
    expect(savedEmails[0].errorMessage).toContain('smtp down');
  });

  it('still reports a sent email when the log cannot be written', async () => {
    failSaves = true;

    const results = await send();

    expect(results).toHaveLength(1);
    expect(savedEmails).toHaveLength(0);
  });
});

describe('email status log', () => {
  beforeEach(() => {
    findCalls = [];
  });

  // regression: the status query returned every organization's email log
  // and never reported the send status
  it('scopes the query to the organization and reports the status', async () => {
    const results = await Emailer.status(
      'realm-1',
      null,
      2024010100,
      2024020100
    );

    expect(findCalls).toHaveLength(1);
    expect(findCalls[0].query.realmId).toEqual('realm-1');
    expect(findCalls[0].query.$and).toEqual([
      { 'params.term': { $gte: 2024010100 } },
      { 'params.term': { $lte: 2024020100 } }
    ]);
    expect(findCalls[0].projection.status).toBe(true);
    expect(findCalls[0].projection.errorMessage).toBe(true);
    expect(results).toEqual([]);
  });
});
