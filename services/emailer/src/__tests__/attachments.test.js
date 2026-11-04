import { fileURLToPath } from 'url';
import fs from 'fs';
import i18n from 'i18n';
import { jest } from '@jest/globals';
import os from 'os';
import path from 'path';

const fetchPDF = jest.fn();

jest.unstable_mockModule('../emailparts/attachments/fetchpdf.js', () => ({
  default: fetchPDF
}));

const EmailAttachments = await import('../emailattachments.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));

i18n.configure({
  locales: ['en'],
  directory: path.join(__dirname, '..', 'locales'),
  updateFiles: false
});

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emailer-attachments-'));

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('email attachments', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('attaches nothing for templates outside the rent document list', async () => {
    const result = await EmailAttachments.build(
      'Bearer token',
      'en',
      'org-1',
      'reset_password',
      'account-1',
      {},
      { tenant: {} }
    );

    expect(result).toEqual({ attachment: [] });
    expect(fetchPDF).not.toHaveBeenCalled();
  });

  it('fetches the pdf under a localized file name and attaches it', async () => {
    const pdfPath = path.join(tmpDir, 'generated.pdf');
    fs.writeFileSync(pdfPath, 'pdf-bytes');
    fetchPDF.mockResolvedValue(pdfPath);

    const result = await EmailAttachments.build(
      'Bearer token',
      'en',
      'org-1',
      'invoice',
      'tenant-1',
      { term: '2024030100' },
      { tenant: { name: 'John Tenant', reference: 'REF01' } }
    );

    // 'invoice' is localized to 'rent receipt' in en
    const filename = 'rent receipt-John Tenant-03_24_REF01.pdf';
    expect(fetchPDF).toHaveBeenCalledWith(
      'Bearer token',
      'org-1',
      'invoice',
      'tenant-1',
      { term: '2024030100' },
      filename
    );
    expect(result.attachment).toHaveLength(1);
    expect(result.attachment[0].filename).toEqual(filename);
    expect(result.attachment[0].data.toString()).toEqual('pdf-bytes');
  });
});
