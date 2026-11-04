import { jest } from '@jest/globals';

const sendMail = jest.fn().mockResolvedValue({
  messageId: 'message-id',
  response: 'ok'
});
const createTransport = jest.fn(() => ({ sendMail }));

jest.unstable_mockModule('nodemailer', () => ({
  default: { createTransport }
}));

const mailgunTransport = { transport: 'mailgun' };
const mailgun = jest.fn(() => mailgunTransport);

jest.unstable_mockModule('nodemailer-mailgun-transport', () => ({
  default: mailgun
}));

let envValues = {};

jest.unstable_mockModule('@bayle/common', () => ({
  Crypto: { decrypt: jest.fn((value) => `decrypted-${value}`) },
  Service: {
    getInstance: () => ({
      envConfig: { getValues: () => envValues }
    })
  }
}));

const EmailEngine = await import('../emailengine.js');

const email = {
  from: 'from@example.com',
  replyTo: 'reply@example.com',
  to: 'tenant@example.com',
  subject: 'subject',
  text: 'text',
  html: '<p>html</p>',
  attachment: []
};

const landlordWithSmtp = (smtp) => ({
  landlord: { thirdParties: { smtp: { selected: true, ...smtp } } }
});

describe('sendEmail over SMTP', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    envValues = {};
  });

  // regression: the transport was built with `config.ports` (sic), so the
  // configured port was ignored and nodemailer fell back to its default
  it('honors the configured server and port (e.g. a local relay)', async () => {
    await EmailEngine.sendEmail(
      email,
      landlordWithSmtp({
        server: 'host.docker.internal',
        port: 1025,
        secure: false,
        authentication: false
      })
    );

    expect(createTransport).toHaveBeenCalledWith({
      host: 'host.docker.internal',
      port: 1025,
      secure: false,
      auth: undefined
    });
  });

  it('passes credentials only when authentication is enabled', async () => {
    await EmailEngine.sendEmail(
      email,
      landlordWithSmtp({
        server: 'smtp.example.com',
        port: 465,
        secure: true,
        authentication: true,
        username: 'user',
        password: 'encrypted'
      })
    );

    expect(createTransport).toHaveBeenCalledWith({
      host: 'smtp.example.com',
      port: 465,
      secure: true,
      auth: { user: 'user', pass: 'decrypted-encrypted' }
    });
  });
});

describe('sendEmail with the landlord email services', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    envValues = {};
  });

  it('authenticates on gmail with the decrypted app password', async () => {
    await EmailEngine.sendEmail(email, {
      landlord: {
        thirdParties: {
          gmail: {
            selected: true,
            email: 'landlord@gmail.com',
            appPassword: 'encrypted-app-password'
          }
        }
      }
    });

    expect(createTransport).toHaveBeenCalledWith({
      host: 'smtp.gmail.com',
      port: 587,
      secure: false,
      auth: {
        user: 'landlord@gmail.com',
        pass: 'decrypted-encrypted-app-password'
      }
    });
  });

  it('builds the mailgun transport with the decrypted api key', async () => {
    const result = await EmailEngine.sendEmail(
      {
        ...email,
        attachment: [{ filename: 'invoice.pdf', data: 'pdf-bytes' }]
      },
      {
        landlord: {
          thirdParties: {
            mailgun: {
              selected: true,
              apiKey: 'encrypted-api-key',
              domain: 'mg.example.com'
            }
          }
        }
      }
    );

    expect(mailgun).toHaveBeenCalledWith({
      auth: { api_key: 'decrypted-encrypted-api-key', domain: 'mg.example.com' }
    });
    expect(createTransport).toHaveBeenCalledWith(mailgunTransport);
    expect(sendMail).toHaveBeenCalledWith({
      from: 'from@example.com',
      replyTo: 'reply@example.com',
      to: 'tenant@example.com',
      bcc: undefined,
      subject: 'subject',
      text: 'text',
      html: '<p>html</p>',
      attachments: [{ filename: 'invoice.pdf', content: 'pdf-bytes' }]
    });
    expect(result).toEqual({ id: 'message-id', message: 'ok' });
  });

  it('throws when the landlord has not configured an email service', () => {
    expect(() =>
      EmailEngine.sendEmail(email, { landlord: { thirdParties: {} } })
    ).toThrow('the landlord email service has not been configured');
  });
});

describe('sendEmail with the app email service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    envValues = {};
  });

  it('uses the GMAIL env config without decrypting the password', async () => {
    envValues = {
      GMAIL: { email: 'app@gmail.com', appPassword: 'app-password' }
    };

    await EmailEngine.sendEmail(email, { useAppEmailService: true });

    expect(createTransport).toHaveBeenCalledWith({
      host: 'smtp.gmail.com',
      port: 587,
      secure: false,
      auth: { user: 'app@gmail.com', pass: 'app-password' }
    });
  });

  it('uses the SMTP env config and maps attachments', async () => {
    envValues = {
      SMTP: {
        server: 'smtp.app.com',
        port: 587,
        secure: false,
        authentication: true,
        username: 'app-user',
        password: 'app-password'
      }
    };

    const result = await EmailEngine.sendEmail(
      {
        ...email,
        attachment: [{ filename: 'rentcall.pdf', data: 'pdf-bytes' }]
      },
      { useAppEmailService: true }
    );

    expect(createTransport).toHaveBeenCalledWith({
      host: 'smtp.app.com',
      port: 587,
      secure: false,
      auth: { user: 'app-user', pass: 'app-password' }
    });
    expect(sendMail).toHaveBeenCalledWith({
      from: 'from@example.com',
      replyTo: 'reply@example.com',
      to: 'tenant@example.com',
      bcc: undefined,
      subject: 'subject',
      text: 'text',
      html: '<p>html</p>',
      attachments: [{ filename: 'rentcall.pdf', content: 'pdf-bytes' }]
    });
    expect(result).toEqual({ id: 'message-id', message: 'ok' });
  });

  it('uses the MAILGUN env config without decrypting the api key', async () => {
    envValues = { MAILGUN: { apiKey: 'app-api-key', domain: 'mg.app.com' } };

    await EmailEngine.sendEmail(email, { useAppEmailService: true });

    expect(mailgun).toHaveBeenCalledWith({
      auth: { api_key: 'app-api-key', domain: 'mg.app.com' }
    });
    expect(createTransport).toHaveBeenCalledWith(mailgunTransport);
  });

  it('throws when the app email service is not configured', () => {
    expect(() =>
      EmailEngine.sendEmail(email, { useAppEmailService: true })
    ).toThrow('the app email service has not been configured');
  });

  it('throws when the configured service is not supported', () => {
    envValues = { SMTP: { name: 'carrier-pigeon' } };

    expect(() =>
      EmailEngine.sendEmail(email, { useAppEmailService: true })
    ).toThrow('carrier-pigeon is not supported');
  });
});
