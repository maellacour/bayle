import { fileURLToPath } from 'url';
import fs from 'fs';
import { jest } from '@jest/globals';
import os from 'os';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// render the real templates with the real ejs engine
const TEMPLATES_DIRECTORY = path.join(__dirname, '..', '..', 'templates');
const TEMPORARY_DIRECTORY = path.join(os.tmpdir(), 'mre-pdf-test-tmp');
const PDF_DIRECTORY = path.join(os.tmpdir(), 'mre-pdf-test-pdfs');

const engineStart = jest.fn();
const engineStop = jest.fn();
const engineGenerate = jest.fn();
const dataPicker = jest.fn();

jest.unstable_mockModule('@bayle/common', () => ({
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
  },
  Service: {
    getInstance: () => ({
      envConfig: {
        getValues: () => ({
          TEMPLATES_DIRECTORY,
          TEMPORARY_DIRECTORY,
          PDF_DIRECTORY
        })
      }
    })
  }
}));
jest.unstable_mockModule('../engine/chromeheadless.js', () => ({
  start: engineStart,
  stop: engineStop,
  generate: engineGenerate
}));
jest.unstable_mockModule('../datapicker.js', () => ({ default: dataPicker }));

const pdf = await import('../pdf.js');

// shaped like the output of data/invoice/index.js get()
const invoiceData = () => ({
  fileName: 'John Tenant-2024010100',
  cssUrl: 'file:///templates/css/print.css',
  logoUrl: 'file:///templates/img/logo.png',
  landlord: {
    name: 'Our Organization',
    locale: 'en',
    currency: 'USD',
    isCompany: false,
    hasAddress: true,
    hasSignature: false,
    addresses: [
      {
        street1: '1 Main St',
        street2: '',
        zipCode: '12345',
        city: 'Springfield',
        state: '',
        country: ''
      }
    ],
    contacts: [{ phone1: '555-0100', phone2: '', email: 'org@example.com' }]
  },
  tenant: {
    name: 'John Tenant',
    isCompany: false,
    addresses: [
      {
        street1: '2 High St',
        street2: '',
        zipCode: '54321',
        city: 'Shelbyville',
        state: '',
        country: ''
      }
    ],
    contract: {
      beginDate: new Date(2024, 0, 1),
      lease: { timeRange: 'months' }
    },
    rents: [
      {
        term: '2024010100',
        period: '2024010100',
        documentDate: '15/01/2024',
        billingReference: '01_24_REF1',
        preTaxAmounts: [{ description: 'Rent January 2024', amount: 500 }],
        charges: [{ description: 'Charges', amount: 50 }],
        discounts: [],
        debts: [],
        vats: [],
        total: {
          subTotal: 550,
          vat: 0,
          balance: 0,
          grandTotal: 550,
          payment: 100,
          newBalance: 450
        }
      }
    ]
  }
});

beforeEach(() => {
  dataPicker.mockReset();
  dataPicker.mockResolvedValue(invoiceData());
  engineGenerate.mockReset();
  engineGenerate.mockResolvedValue('/generated/invoice.pdf');
});

describe('start and exit', () => {
  it('creates the working directories and starts the engine', async () => {
    fs.rmSync(TEMPORARY_DIRECTORY, { recursive: true, force: true });
    fs.rmSync(PDF_DIRECTORY, { recursive: true, force: true });

    await pdf.start();

    expect(fs.existsSync(TEMPORARY_DIRECTORY)).toBe(true);
    expect(fs.existsSync(PDF_DIRECTORY)).toBe(true);
    expect(engineStart).toHaveBeenCalled();

    // directories already exist: start must not fail
    await pdf.start();
  });

  it('removes the temporary directory and stops the engine', async () => {
    fs.mkdirSync(TEMPORARY_DIRECTORY, { recursive: true });

    await pdf.exit();

    expect(fs.existsSync(TEMPORARY_DIRECTORY)).toBe(false);
    expect(engineStop).toHaveBeenCalled();
  });
});

describe('generate', () => {
  it('renders the real invoice template and hands it to the pdf engine', async () => {
    const params = {
      id: 'tenant-1',
      term: '2024010100',
      organizationId: 'realm-a'
    };

    const pdfFile = await pdf.generate('invoice', params);

    expect(pdfFile).toEqual('/generated/invoice.pdf');
    expect(dataPicker).toHaveBeenCalledWith('invoice', params);
    expect(engineGenerate).toHaveBeenCalledWith(
      'invoice',
      expect.any(String),
      'John Tenant-2024010100'
    );

    const html = engineGenerate.mock.calls[0][1];
    expect(html).toContain('Our Organization');
    expect(html).toContain('John Tenant');
    expect(html).toContain('Invoice');
    expect(html).toContain('01_24_REF1');
    // formatTerm renders a monthly term, formatNumber the totals
    expect(html).toContain('January 2024');
    expect(html).toContain('$550.00');
    expect(html).toContain('$450.00');
  });

  it('refuses to generate a document without a template', async () => {
    await expect(pdf.generate('doesnotexist', {})).rejects.toThrow(
      'not existing template'
    );
    expect(dataPicker).not.toHaveBeenCalled();
    expect(engineGenerate).not.toHaveBeenCalled();
  });

  it('uses the configured view and pdf engines', async () => {
    const viewEngine = jest.fn(async () => '<html>override</html>');
    const altGenerate = jest.fn(async () => '/alt/invoice.pdf');
    pdf.set('view engine', viewEngine);
    pdf.set('pdf engine', { generate: altGenerate });

    const pdfFile = await pdf.generate('invoice', { id: 'tenant-1' });

    expect(pdfFile).toEqual('/alt/invoice.pdf');
    expect(viewEngine).toHaveBeenCalled();
    expect(altGenerate).toHaveBeenCalledWith(
      'invoice',
      '<html>override</html>',
      'John Tenant-2024010100'
    );
  });
});
