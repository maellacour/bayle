import { jest } from '@jest/globals';

let envValues = {};

jest.unstable_mockModule('@bayle/common', () => ({
  Service: {
    getInstance: () => ({
      envConfig: { getValues: () => envValues }
    })
  }
}));

const EmailRecipients = await import('../emailrecipients.js');
const InvoiceRecipients = await import(
  '../emailparts/recipients/invoice/index.js'
);
const OtpRecipients = await import('../emailparts/recipients/otp/index.js');
const RentcallLastReminderRecipients = await import(
  '../emailparts/recipients/rentcall_last_reminder/index.js'
);
const RentcallRecipients = await import(
  '../emailparts/recipients/rentcall/index.js'
);
const RentcallReminderRecipients = await import(
  '../emailparts/recipients/rentcall_reminder/index.js'
);
const ResetPasswordRecipients = await import(
  '../emailparts/recipients/reset_password/index.js'
);

const GMAIL = {
  fromEmail: 'gmail-from@app.com',
  replyToEmail: 'gmail-reply@app.com',
  bccEmails: 'gmail-bcc@app.com'
};
const MAILGUN = {
  fromEmail: 'mailgun-from@app.com',
  replyToEmail: 'mailgun-reply@app.com',
  bccEmails: 'mailgun-bcc@app.com'
};
const SMTP = {
  fromEmail: 'smtp-from@app.com',
  replyToEmail: 'smtp-reply@app.com',
  bccEmails: 'smtp-bcc@app.com'
};

beforeEach(() => {
  envValues = {};
});

describe('emailrecipients dispatcher', () => {
  it('returns no recipient for an unknown template', async () => {
    const recipients = await EmailRecipients.build(
      'en',
      'unknown_template',
      'user@example.com',
      {},
      {}
    );

    expect(recipients).toEqual([]);
  });

  it('delegates to the template recipients module', async () => {
    envValues = { GMAIL };

    const recipients = await EmailRecipients.build(
      'en',
      'otp',
      'User@Example.COM',
      {},
      {}
    );

    expect(recipients).toEqual([
      {
        to: 'user@example.com',
        from: 'gmail-from@app.com',
        replyTo: 'gmail-reply@app.com',
        bcc: 'gmail-bcc@app.com'
      }
    ]);
  });
});

describe('otp recipients', () => {
  it('falls back to MAILGUN then SMTP when GMAIL is not configured', () => {
    envValues = { MAILGUN, SMTP };
    expect(OtpRecipients.get('a@b.com')[0].from).toEqual(
      'mailgun-from@app.com'
    );

    envValues = { SMTP };
    expect(OtpRecipients.get('a@b.com')[0].from).toEqual('smtp-from@app.com');
  });

  it('fails without a recipient email', () => {
    envValues = { GMAIL };
    expect(() => OtpRecipients.get(undefined)).toThrow(
      'recipient email not found'
    );
  });

  it('fails when the app email service is not configured', () => {
    expect(() => OtpRecipients.get('a@b.com')).toThrow(
      'the app email service has not been configured'
    );
  });
});

describe('reset password recipients', () => {
  it('sends only from the app service without reply-to or bcc', () => {
    envValues = { GMAIL, MAILGUN, SMTP };

    expect(ResetPasswordRecipients.get('User@Example.COM')).toEqual([
      { to: 'user@example.com', from: 'gmail-from@app.com' }
    ]);
  });

  it('falls back to MAILGUN then SMTP when GMAIL is not configured', () => {
    envValues = { MAILGUN, SMTP };
    expect(ResetPasswordRecipients.get('a@b.com')[0].from).toEqual(
      'mailgun-from@app.com'
    );

    envValues = { SMTP };
    expect(ResetPasswordRecipients.get('a@b.com')[0].from).toEqual(
      'smtp-from@app.com'
    );
  });

  it('fails without a recipient email', () => {
    envValues = { GMAIL };
    expect(() => ResetPasswordRecipients.get(undefined)).toThrow(
      'recipient email not found'
    );
  });

  it('fails when the app email service is not configured', () => {
    expect(() => ResetPasswordRecipients.get('a@b.com')).toThrow(
      'the app email service has not been configured'
    );
  });
});

describe('rent email recipients', () => {
  it('reuses the invoice recipients for the rentcall templates', () => {
    expect(RentcallRecipients.get).toBe(InvoiceRecipients.get);
    expect(RentcallReminderRecipients.get).toBe(InvoiceRecipients.get);
    expect(RentcallLastReminderRecipients.get).toBe(InvoiceRecipients.get);
  });
});
