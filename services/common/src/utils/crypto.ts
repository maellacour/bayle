import * as crypto from 'crypto';
import { EnvironmentValues } from '@bayle/types';
import Service from './service.js';

// v2 values are AES-256-GCM with a random IV: `v2:<iv>:<authTag>:<data>`
// (hex). Anything else is a legacy AES-256-CBC value encrypted with a
// static IV derived from CIPHER_IV_KEY — readable, but no longer produced.
const GCM_PREFIX = 'v2:';

function _cipherKey(config: EnvironmentValues) {
  const key = config.CIPHER_KEY;
  if (!key) {
    throw new Error('CIPHER_KEY is not set');
  }
  return crypto.createHash('sha256').update(key).digest();
}

function _legacyIV(config: EnvironmentValues) {
  const ivKey = config.CIPHER_IV_KEY;
  if (!ivKey) {
    throw new Error('CIPHER_IV_KEY is not set');
  }

  const iv = crypto.createHash('sha256').update(ivKey).digest();
  const bufferedIV = Buffer.allocUnsafe(16);
  iv.copy(bufferedIV);
  return bufferedIV;
}

export function encrypt(text: string) {
  const config = Service.getInstance()?.envConfig.getValues() || {};
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', _cipherKey(config), iv);
  const encrypted = Buffer.concat([
    cipher.update(text, 'utf8'),
    cipher.final()
  ]);
  return [
    GCM_PREFIX + iv.toString('hex'),
    cipher.getAuthTag().toString('hex'),
    encrypted.toString('hex')
  ].join(':');
}

export function decrypt(encryptedText: string) {
  const config = Service.getInstance()?.envConfig.getValues() || {};

  if (encryptedText.startsWith(GCM_PREFIX)) {
    const [, ivHex, authTagHex, dataHex] = encryptedText.split(':');
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      _cipherKey(config),
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
    return Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final()
    ]).toString('utf8');
  }

  // legacy aes-256-cbc value: kept to read secrets stored before v2
  const decipher = crypto.createDecipheriv(
    'aes-256-cbc',
    _cipherKey(config),
    _legacyIV(config)
  );
  return [
    decipher.update(encryptedText, 'hex', 'binary'),
    decipher.final('binary')
  ].join('');
}
