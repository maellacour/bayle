import {
  matchesDeclaredMimetype,
  sanitize,
  sanitizePath
} from '../utils/index.js';
import fs from 'fs';
import os from 'os';
import path from 'path';

const writeTmp = (name, content) => {
  const filePath = path.join(os.tmpdir(), `upload-validation-${name}`);
  fs.writeFileSync(filePath, content);
  return filePath;
};

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52
]);
const JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00
]);
const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n');
const HTML_BYTES = Buffer.from('<html><script>alert(1)</script></html>');

describe('matchesDeclaredMimetype', () => {
  it('accepts files whose content matches the declared type', async () => {
    expect(
      await matchesDeclaredMimetype(writeTmp('ok.png', PNG_BYTES), 'image/png')
    ).toBe(true);
    expect(
      await matchesDeclaredMimetype(
        writeTmp('ok.pdf', PDF_BYTES),
        'application/pdf'
      )
    ).toBe(true);
  });

  it('accepts the jpg/jpe aliases of image/jpeg', async () => {
    expect(
      await matchesDeclaredMimetype(writeTmp('ok.jpg', JPEG_BYTES), 'image/jpg')
    ).toBe(true);
  });

  // regression: only the client-declared mimetype was checked, so an HTML
  // or script file declared image/png was stored and served
  it('rejects content that does not match the declared type', async () => {
    expect(
      await matchesDeclaredMimetype(
        writeTmp('fake.png', HTML_BYTES),
        'image/png'
      )
    ).toBe(false);
    expect(
      await matchesDeclaredMimetype(
        writeTmp('mismatch.pdf', PNG_BYTES),
        'application/pdf'
      )
    ).toBe(false);
  });
});

describe('file name sanitization', () => {
  it('neutralizes traversal in file names', () => {
    expect(sanitize('../../etc/passwd')).not.toContain('/');
    expect(sanitize('..')).toEqual('_');
  });

  it('sanitizes each path segment but keeps the separators', () => {
    expect(sanitizePath('a/../b')).toEqual('a/_/b');
    expect(sanitizePath('folder/file.png')).toEqual('folder/file.png');
  });
});
