import { jest } from '@jest/globals';

const decrypt = jest.fn((value) => `decrypted-${value}`);
const createReadStream = jest.fn(() => 'file-stream');
const statSync = jest.fn(() => ({ size: 1234 }));

// fake v3 client: records its config and every command sent
const clients = [];
let send;

class FakeS3Client {
  constructor(config) {
    this.config = config;
    clients.push(this);
  }
  send(command) {
    return send(command);
  }
}

const command = (name) =>
  class {
    constructor(input) {
      this.name = name;
      this.input = input;
    }
  };

jest.unstable_mockModule('@aws-sdk/client-s3', () => ({
  S3Client: FakeS3Client,
  GetObjectCommand: command('GetObject'),
  PutObjectCommand: command('PutObject'),
  DeleteObjectCommand: command('DeleteObject')
}));
jest.unstable_mockModule('fs-extra', () => ({
  default: { createReadStream, statSync }
}));
jest.unstable_mockModule('@bayle/common', () => ({
  Crypto: { decrypt },
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
  }
}));

const s3 = await import('../utils/s3.js');

const b2Config = {
  keyId: 'key-id',
  applicationKey: 'app-key',
  endpoint: 's3.us-west-004.backblazeb2.com',
  bucket: 'bucket'
};

beforeEach(() => {
  clients.length = 0;
  send = jest.fn(async () => ({}));
  jest.clearAllMocks();
});

describe('isEnabled', () => {
  it('requires the four b2 settings', () => {
    expect(s3.isEnabled(b2Config)).toBe(true);
    for (const missing of ['keyId', 'applicationKey', 'endpoint', 'bucket']) {
      expect(s3.isEnabled({ ...b2Config, [missing]: '' })).toBe(false);
    }
    expect(s3.isEnabled(undefined)).toBe(false);
  });
});

describe('client configuration', () => {
  it('uses the decrypted credentials of the organization', async () => {
    await s3.downloadFile(b2Config, 'org/file.pdf');

    expect(clients[0].config.credentials).toEqual({
      accessKeyId: 'decrypted-key-id',
      secretAccessKey: 'decrypted-app-key'
    });
  });

  // the settings accept a bare host name; the v3 client needs a URL and a
  // region, which B2 endpoints carry
  it('turns a bare B2 host name into a URL and its region', async () => {
    await s3.downloadFile(b2Config, 'org/file.pdf');

    expect(clients[0].config.endpoint).toBe(
      'https://s3.us-west-004.backblazeb2.com'
    );
    expect(clients[0].config.region).toBe('us-west-004');
  });

  it('keeps a full endpoint URL and defaults the region elsewhere', async () => {
    await s3.downloadFile(
      { ...b2Config, endpoint: 'http://minio.local:9000' },
      'org/file.pdf'
    );

    expect(clients[0].config.endpoint).toBe('http://minio.local:9000');
    expect(clients[0].config.region).toBe('us-east-1');
  });

  // B2 has rejected the CRC32 checksums the SDK sends by default
  it('only sends checksums where the S3 API requires them', async () => {
    await s3.downloadFile(b2Config, 'org/file.pdf');

    expect(clients[0].config.requestChecksumCalculation).toBe('WHEN_REQUIRED');
    expect(clients[0].config.responseChecksumValidation).toBe('WHEN_REQUIRED');
  });

  // v2 stored the credentials in a process-wide config: one client per call
  // keeps each organization's credentials to its own requests
  it('creates a client per call', async () => {
    await s3.downloadFile(b2Config, 'a');
    await s3.downloadFile({ ...b2Config, keyId: 'other-key' }, 'b');

    expect(clients).toHaveLength(2);
    expect(clients[1].config.credentials.accessKeyId).toBe(
      'decrypted-other-key'
    );
  });
});

describe('downloadFile', () => {
  it('resolves the object body stream', async () => {
    send = jest.fn(async () => ({ Body: 'object-stream' }));

    await expect(s3.downloadFile(b2Config, 'org/file.pdf')).resolves.toBe(
      'object-stream'
    );
    expect(send.mock.calls[0][0]).toMatchObject({
      name: 'GetObject',
      input: { Bucket: 'bucket', Key: 'org/file.pdf' }
    });
  });

  // with v2 a missing object errored on the stream, out of the routes'
  // try/catch; the promise now rejects so they can answer 404
  it('rejects when the object cannot be read', async () => {
    send = jest.fn(async () => {
      throw new Error('NoSuchKey');
    });

    await expect(s3.downloadFile(b2Config, 'missing')).rejects.toThrow(
      'NoSuchKey'
    );
  });
});

describe('uploadFile', () => {
  it('streams the file with its length and resolves the version', async () => {
    send = jest.fn(async () => ({ VersionId: 'version-1' }));

    const result = await s3.uploadFile(b2Config, {
      file: { path: '/tmp/upload' },
      fileName: 'lease.pdf',
      url: 'org/lease.pdf'
    });

    expect(result).toEqual({
      fileName: 'lease.pdf',
      key: 'org/lease.pdf',
      versionId: 'version-1'
    });
    expect(createReadStream).toHaveBeenCalledWith('/tmp/upload');
    expect(send.mock.calls[0][0]).toMatchObject({
      name: 'PutObject',
      input: {
        Bucket: 'bucket',
        Key: 'org/lease.pdf',
        Body: 'file-stream',
        ContentLength: 1234
      }
    });
  });

  it('rejects when the bucket reports an error', async () => {
    send = jest.fn(async () => {
      throw new Error('AccessDenied');
    });

    await expect(
      s3.uploadFile(b2Config, {
        file: { path: '/tmp/upload' },
        fileName: 'f',
        url: 'k'
      })
    ).rejects.toThrow('AccessDenied');
  });

  it('rejects when the file cannot be read', async () => {
    statSync.mockImplementationOnce(() => {
      throw new Error('ENOENT');
    });

    await expect(
      s3.uploadFile(b2Config, {
        file: { path: '/tmp/missing' },
        fileName: 'f',
        url: 'k'
      })
    ).rejects.toThrow('ENOENT');
    expect(send).not.toHaveBeenCalled();
  });
});

describe('deleteFiles', () => {
  // DeleteObjects requires a checksum B2 may reject: one DeleteObject per key
  it('deletes every key with its version, one request each', async () => {
    await s3.deleteFiles(b2Config, [
      { url: 'org/a.pdf', versionId: 'v1' },
      { url: 'org/b.pdf' }
    ]);

    expect(send.mock.calls.map(([cmd]) => cmd)).toEqual([
      {
        name: 'DeleteObject',
        input: { Bucket: 'bucket', Key: 'org/a.pdf', VersionId: 'v1' }
      },
      {
        name: 'DeleteObject',
        input: { Bucket: 'bucket', Key: 'org/b.pdf', VersionId: undefined }
      }
    ]);
    expect(clients).toHaveLength(1);
  });

  it('rejects when the bucket reports an error', async () => {
    send = jest.fn(async () => {
      throw new Error('AccessDenied');
    });

    await expect(
      s3.deleteFiles(b2Config, [{ url: 'org/a.pdf' }])
    ).rejects.toThrow('AccessDenied');
  });

  it('rejects when the client cannot be created', async () => {
    decrypt.mockImplementationOnce(() => {
      throw new Error('bad cipher');
    });

    await expect(
      s3.deleteFiles(b2Config, [{ url: 'org/a.pdf' }])
    ).rejects.toThrow('bad cipher');
  });
});
