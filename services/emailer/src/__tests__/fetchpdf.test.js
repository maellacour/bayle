import fs from 'fs';
import { jest } from '@jest/globals';
import os from 'os';
import { PassThrough } from 'stream';
import path from 'path';

const axiosGet = jest.fn();

jest.unstable_mockModule('axios', () => ({
  default: { get: axiosGet }
}));

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emailer-fetchpdf-'));

jest.unstable_mockModule('@bayle/common', () => ({
  Service: {
    getInstance: () => ({
      envConfig: {
        getValues: () => ({
          PDFGENERATOR_URL: 'http://pdfgenerator:8300/pdfgenerator',
          TEMPORARY_DIRECTORY: tmpDir
        })
      }
    })
  }
}));

const { default: fetchPDF } = await import(
  '../emailparts/attachments/fetchpdf.js'
);

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('fetchPDF', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('streams the generated document into the temporary directory', async () => {
    const stream = new PassThrough();
    axiosGet.mockResolvedValue({ data: stream });

    const promise = fetchPDF(
      'Bearer token',
      'org-1',
      'invoice',
      'tenant-1',
      { term: '2024030100' },
      'invoice.pdf'
    );
    stream.end('pdf-bytes');

    const filePath = await promise;
    expect(filePath).toEqual(path.join(tmpDir, 'invoice', 'invoice.pdf'));
    expect(fs.readFileSync(filePath, 'utf8')).toEqual('pdf-bytes');
    expect(axiosGet).toHaveBeenCalledWith(
      'http://pdfgenerator:8300/pdfgenerator/documents/invoice/tenant-1/2024030100',
      {
        responseType: 'stream',
        headers: { authorization: 'Bearer token', organizationid: 'org-1' }
      }
    );
  });

  it('rejects when the file cannot be written', async () => {
    const stream = new PassThrough();
    axiosGet.mockResolvedValue({ data: stream });
    // make the destination unwritable: a directory sits at the file path
    fs.mkdirSync(path.join(tmpDir, 'rentcall', 'blocked.pdf'), {
      recursive: true
    });

    const promise = fetchPDF(
      'Bearer token',
      'org-1',
      'rentcall',
      'tenant-1',
      { term: '2024030100' },
      'blocked.pdf'
    );
    stream.end('pdf-bytes');

    await expect(promise).rejects.toThrow('EISDIR');
  });
});
