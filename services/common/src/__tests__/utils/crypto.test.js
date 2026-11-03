/* eslint-env node, mocha */
// Test the compiled output (the source is TypeScript with no Jest transform
// configured); the service singleton is mocked to provide the cipher keys.
import crypto from 'crypto';
import { jest } from '@jest/globals';

jest.unstable_mockModule('../../../dist/utils/service.js', () => ({
  default: {
    getInstance: () => ({
      envConfig: {
        getValues: () => ({
          CIPHER_KEY: 'test-cipher-key',
          CIPHER_IV_KEY: 'test-cipher-iv-key'
        })
      }
    })
  }
}));

const { encrypt, decrypt } = await import('../../../dist/utils/crypto.js');

// replicates the pre-v2 cipher: aes-256-cbc with a static IV derived from
// CIPHER_IV_KEY, to prove stored legacy values remain readable
const legacyEncrypt = (text) => {
  const key = crypto.createHash('sha256').update('test-cipher-key').digest();
  const ivDigest = crypto
    .createHash('sha256')
    .update('test-cipher-iv-key')
    .digest();
  const iv = Buffer.allocUnsafe(16);
  ivDigest.copy(iv);
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
  return [cipher.update(text, 'binary', 'hex'), cipher.final('hex')].join('');
};

describe('crypto', () => {
  it('round-trips a secret', () => {
    expect(decrypt(encrypt('s3cret-value'))).toEqual('s3cret-value');
  });

  it('produces v2 values with a fresh IV on every call', () => {
    const first = encrypt('same-secret');
    const second = encrypt('same-secret');

    expect(first.startsWith('v2:')).toBe(true);
    // a static IV made equal plaintexts produce equal ciphertexts
    expect(first).not.toEqual(second);
    expect(decrypt(first)).toEqual('same-secret');
    expect(decrypt(second)).toEqual('same-secret');
  });

  it('still decrypts legacy aes-256-cbc values', () => {
    expect(decrypt(legacyEncrypt('legacy-secret'))).toEqual('legacy-secret');
  });

  it('rejects tampered v2 values', () => {
    const [prefix, iv, authTag, data] = encrypt('tamper-me').split(':');
    const flipped = data.endsWith('0')
      ? `${data.slice(0, -1)}1`
      : `${data.slice(0, -1)}0`;

    expect(() => decrypt([prefix, iv, authTag, flipped].join(':'))).toThrow();
  });
});
