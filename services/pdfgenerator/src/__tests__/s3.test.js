import { jest } from '@jest/globals';

const decrypt = jest.fn((value) => `decrypted-${value}`);
const createReadStream = jest.fn(() => 'file-stream');

const s3ConstructorArgs = [];
const getObject = jest.fn(() => ({ createReadStream: () => 'object-stream' }));
const putObject = jest.fn();
const deleteObjects = jest.fn();

class FakeCredentials {
  constructor(accessKeyId, secretAccessKey) {
    this.accessKeyId = accessKeyId;
    this.secretAccessKey = secretAccessKey;
  }
}

class FakeEndpoint {
  constructor(endpoint) {
    this.endpoint = endpoint;
  }
}

class FakeS3 {
  constructor(options) {
    s3ConstructorArgs.push(options);
  }
  getObject(params) {
    return getObject(params);
  }
  putObject(params, callback) {
    return putObject(params, callback);
  }
  deleteObjects(params, callback) {
    return deleteObjects(params, callback);
  }
}

const awsMock = {
  config: {},
  Credentials: FakeCredentials,
  Endpoint: FakeEndpoint,
  S3: FakeS3
};

jest.unstable_mockModule('aws-sdk', () => ({ default: awsMock }));
jest.unstable_mockModule('fs-extra', () => ({
  default: { createReadStream }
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
  endpoint: 's3.eu-central-003.backblazeb2.com',
  bucket: 'my-bucket'
};

describe('isEnabled', () => {
  it('requires the four b2 settings', () => {
    expect(s3.isEnabled(b2Config)).toBe(true);
    expect(s3.isEnabled(undefined)).toBe(false);
    expect(s3.isEnabled({})).toBe(false);
    expect(s3.isEnabled({ ...b2Config, keyId: '' })).toBe(false);
    expect(s3.isEnabled({ ...b2Config, applicationKey: '' })).toBe(false);
    expect(s3.isEnabled({ ...b2Config, endpoint: '' })).toBe(false);
    expect(s3.isEnabled({ ...b2Config, bucket: '' })).toBe(false);
  });
});

describe('downloadFile', () => {
  it('reads the object from the configured bucket with decrypted credentials', () => {
    const stream = s3.downloadFile(b2Config, 'myorg-realm-a/doc.pdf');

    expect(stream).toEqual('object-stream');
    expect(getObject).toHaveBeenCalledWith({
      Bucket: 'my-bucket',
      Key: 'myorg-realm-a/doc.pdf'
    });
    expect(awsMock.config.credentials).toBeInstanceOf(FakeCredentials);
    expect(awsMock.config.credentials.accessKeyId).toEqual('decrypted-key-id');
    expect(awsMock.config.credentials.secretAccessKey).toEqual(
      'decrypted-app-key'
    );
    const lastS3Options = s3ConstructorArgs[s3ConstructorArgs.length - 1];
    expect(lastS3Options.endpoint).toBeInstanceOf(FakeEndpoint);
    expect(lastS3Options.endpoint.endpoint).toEqual(b2Config.endpoint);
  });
});

describe('uploadFile', () => {
  it('streams the file to the bucket and resolves the version', async () => {
    putObject.mockImplementationOnce((params, callback) =>
      callback(null, { VersionId: 'version-1' })
    );

    const result = await s3.uploadFile(b2Config, {
      file: { path: '/uploads/myorg-realm-a/doc.pdf' },
      fileName: 'doc.pdf',
      url: 'myorg-realm-a/doc.pdf'
    });

    expect(result).toEqual({
      fileName: 'doc.pdf',
      key: 'myorg-realm-a/doc.pdf',
      versionId: 'version-1'
    });
    expect(createReadStream).toHaveBeenCalledWith(
      '/uploads/myorg-realm-a/doc.pdf'
    );
    expect(putObject).toHaveBeenCalledWith(
      {
        Bucket: 'my-bucket',
        Key: 'myorg-realm-a/doc.pdf',
        Body: 'file-stream'
      },
      expect.any(Function)
    );
  });

  it('rejects when the bucket reports an error', async () => {
    putObject.mockImplementationOnce((params, callback) =>
      callback(new Error('upload failed'))
    );

    await expect(
      s3.uploadFile(b2Config, {
        file: { path: '/uploads/doc.pdf' },
        fileName: 'doc.pdf',
        url: 'myorg-realm-a/doc.pdf'
      })
    ).rejects.toThrow('upload failed');
  });

  it('rejects when the file cannot be read', async () => {
    createReadStream.mockImplementationOnce(() => {
      throw new Error('no such file');
    });

    await expect(
      s3.uploadFile(b2Config, {
        file: { path: '/uploads/missing.pdf' },
        fileName: 'missing.pdf',
        url: 'myorg-realm-a/missing.pdf'
      })
    ).rejects.toThrow('no such file');
  });
});

describe('deleteFiles', () => {
  it('deletes every key with its version', async () => {
    deleteObjects.mockImplementationOnce((params, callback) =>
      callback(null, { Deleted: [{ Key: 'myorg-realm-a/a.pdf' }] })
    );

    const result = await s3.deleteFiles(b2Config, [
      { url: 'myorg-realm-a/a.pdf', versionId: 'v1' },
      { url: 'myorg-realm-a/b.pdf' }
    ]);

    expect(result).toEqual({ Deleted: [{ Key: 'myorg-realm-a/a.pdf' }] });
    expect(deleteObjects).toHaveBeenCalledWith(
      {
        Bucket: 'my-bucket',
        Delete: {
          Objects: [
            { Key: 'myorg-realm-a/a.pdf', VersionId: 'v1' },
            { Key: 'myorg-realm-a/b.pdf', VersionId: undefined }
          ]
        }
      },
      expect.any(Function)
    );
  });

  it('rejects when the bucket reports an error', async () => {
    deleteObjects.mockImplementationOnce((params, callback) =>
      callback(new Error('delete failed'))
    );

    await expect(
      s3.deleteFiles(b2Config, [{ url: 'myorg-realm-a/a.pdf' }])
    ).rejects.toThrow('delete failed');
  });

  it('rejects when the client cannot be created', async () => {
    deleteObjects.mockImplementationOnce(() => {
      throw new Error('client error');
    });

    await expect(
      s3.deleteFiles(b2Config, [{ url: 'myorg-realm-a/a.pdf' }])
    ).rejects.toThrow('client error');
  });
});
