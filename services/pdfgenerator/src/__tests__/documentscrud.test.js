import express from 'express';
import fs from 'fs';
import { jest } from '@jest/globals';
import os from 'os';
import path from 'path';
import request from 'supertest';

const UPLOADS_DIRECTORY = path.join(os.tmpdir(), 'mre-doc-crud-uploads');
const OWN_ORG_DIR = path.join(UPLOADS_DIRECTORY, 'myorg-realm-a');

let tenantByQuery;
let documentByQuery;
let documentsList;
let findOneAndUpdateResult;
let deleteManyResult;
let createdDocuments;
let depositFixture;
let templateFixture;
let uploadSetup;
let capturedUpdate;
let capturedDeleteManyQuery;

const pdfGenerate = jest.fn();
const s3IsEnabled = jest.fn();
const s3UploadFile = jest.fn();
const s3DownloadFile = jest.fn();
const s3DeleteFiles = jest.fn();

class ServiceError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const tenantQuery = (query) => ({
  lean: async () => tenantByQuery(query),
  populate: () => ({ lean: async () => tenantByQuery(query) })
});

jest.unstable_mockModule('@bayle/common', () => ({
  Collections: {
    Tenant: { findOne: jest.fn((query) => tenantQuery(query)) },
    Document: {
      findOne: jest.fn(async (query) => documentByQuery(query)),
      find: jest.fn(async () => documentsList),
      create: jest.fn(async (doc) => {
        createdDocuments.push(doc);
        return doc;
      }),
      findOneAndUpdate: jest.fn(async (query, update, options) => {
        capturedUpdate = { query, update, options };
        return findOneAndUpdateResult;
      }),
      deleteMany: jest.fn(async (query) => {
        capturedDeleteManyQuery = query;
        return deleteManyResult;
      })
    },
    Template: {
      findOne: jest.fn(() => ({ lean: async () => templateFixture }))
    },
    Lease: {
      findOne: jest.fn(() => ({
        lean: async () => ({
          name: 'Lease',
          description: '',
          numberOfTerms: 12,
          timeRange: 'months'
        })
      }))
    }
  },
  Deposit: {
    depositInfo: () => depositFixture,
    retainedAmount: () => 0
  },
  Format: {
    formatCurrency: (locale, currency, value) => `C:${value}`,
    formatNumber: (locale, value) => `N:${value}`
  },
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
  },
  Middlewares: {
    asyncWrapper: (handler) => (req, res, next) =>
      handler(req, res, next).catch(next),
    notRoles: (roles) => (req, res, next) => {
      if (!req.user) {
        return res.sendStatus(401);
      }
      if (!req.user.role) {
        return next();
      }
      if (roles.includes(req.user.role)) {
        return res.sendStatus(403);
      }
      next();
    }
  },
  Service: {
    getInstance: () => ({
      envConfig: { getValues: () => ({ UPLOADS_DIRECTORY }) }
    })
  },
  ServiceError
}));

jest.unstable_mockModule('../pdf.js', () => ({ generate: pdfGenerate }));
jest.unstable_mockModule('../utils/s3.js', () => ({
  isEnabled: s3IsEnabled,
  downloadFile: s3DownloadFile,
  deleteFiles: s3DeleteFiles,
  uploadFile: s3UploadFile
}));
jest.unstable_mockModule('../utils/uploadmiddelware.js', () => ({
  default: () => (req, res, next) => {
    if (uploadSetup) {
      uploadSetup(req);
    }
    next();
  }
}));

const { default: documentsRouterFactory } = await import(
  '../routes/documents.js'
);
const documentsRouter = documentsRouterFactory();

const B2_CONFIG = {
  keyId: 'key',
  applicationKey: 'app-key',
  endpoint: 'endpoint',
  bucket: 'bucket'
};

const landlordUser = {
  type: 'user',
  email: 'landlord@a.com',
  role: 'administrator'
};

const realmA = {
  _id: 'realm-a',
  name: 'My Org',
  locale: 'en',
  currency: 'USD',
  contacts: [],
  addresses: [],
  companyInfo: null,
  signature: '',
  thirdParties: {}
};

// same organization, backblaze configured
const realmAWithS3 = { ...realmA, thirdParties: { b2: B2_CONFIG } };

// organization with company info, signature and an address
const richRealmA = {
  ...realmA,
  contacts: [{ name: 'Owner', email: 'owner@a.com', phone: '555' }],
  addresses: [{ city: 'Springfield' }],
  companyInfo: { name: 'My Org Co', capital: 10000 },
  signature: 'myorg-realm-a/sig.png'
};

const makeApp = ({ user, realm }) => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = user;
    if (realm) {
      req.realm = realm;
    }
    next();
  });
  app.use(documentsRouter);
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) =>
    res.status(err.status || 500).json({ error: err.message })
  );
  return app;
};

const landlordApp = makeApp({ user: landlordUser, realm: realmA });
const s3App = makeApp({ user: landlordUser, realm: realmAWithS3 });
const richApp = makeApp({ user: landlordUser, realm: richRealmA });

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52
]);
const HTML_BYTES = Buffer.from('<html><script>alert(1)</script></html>');

const writeUpload = (name, content) => {
  const filePath = path.join(OWN_ORG_DIR, name);
  fs.writeFileSync(filePath, content);
  return filePath;
};

beforeAll(() => {
  fs.mkdirSync(OWN_ORG_DIR, { recursive: true });
});

beforeEach(() => {
  tenantByQuery = () => null;
  documentByQuery = () => null;
  documentsList = [];
  findOneAndUpdateResult = null;
  deleteManyResult = { acknowledged: true };
  createdDocuments = [];
  depositFixture = { due: 0, refunded: 0, remaining: 0, dueDate: null };
  templateFixture = null;
  uploadSetup = null;
  capturedUpdate = null;
  capturedDeleteManyQuery = null;
  pdfGenerate.mockReset();
  pdfGenerate.mockResolvedValue('/generated.pdf');
  s3IsEnabled.mockReset();
  s3IsEnabled.mockReturnValue(false);
  s3UploadFile.mockReset();
  s3DownloadFile.mockReset();
  s3DeleteFiles.mockReset();
  s3DeleteFiles.mockResolvedValue({});
});

describe('document generation failure', () => {
  it('reports a server error when the pdf cannot be generated', async () => {
    pdfGenerate.mockRejectedValue(new Error('chromium crashed'));

    const res = await request(landlordApp).get('/invoice/tenant-1/2024010100');

    expect(res.status).toBe(500);
  });
});

describe('document list', () => {
  it('lists the documents of the organization', async () => {
    documentsList = [{ _id: 'doc-1' }, { _id: 'doc-2' }];

    const res = await request(landlordApp).get('/');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ _id: 'doc-1' }, { _id: 'doc-2' }]);
  });

  it('reports not found when the query fails', async () => {
    documentsList = null;

    const res = await request(landlordApp).get('/');

    expect(res.status).toBe(404);
  });
});

describe('document download', () => {
  it('returns a text document as json', async () => {
    documentByQuery = (query) =>
      query._id === 'doc-1' && query.realmId === 'realm-a'
        ? { type: 'text', contents: { type: 'doc' }, html: '<p></p>' }
        : null;

    const res = await request(landlordApp).get('/doc-1');

    expect(res.status).toBe(200);
    expect(res.body.type).toEqual('text');
  });

  it('rejects a file document without a url', async () => {
    documentByQuery = () => ({ type: 'file', url: '' });

    const res = await request(landlordApp).get('/doc-1');

    expect(res.status).toBe(422);
  });

  it('falls back to s3 when the file is not on disk', async () => {
    documentByQuery = () => ({
      type: 'file',
      url: 'myorg-realm-a/only-on-s3.pdf'
    });
    s3IsEnabled.mockReturnValue(true);
    s3DownloadFile.mockReturnValue({ pipe: (res) => res.end('s3-content') });

    const res = await request(s3App).get('/doc-1');

    expect(res.status).toBe(200);
    // served as a plain octet-stream download: supertest buffers the body
    expect(res.body.toString()).toEqual('s3-content');
    expect(s3DownloadFile).toHaveBeenCalledWith(
      B2_CONFIG,
      'myorg-realm-a/only-on-s3.pdf'
    );
  });

  // the s3 download is awaited: a missing object reaches the route's
  // try/catch and answers 404 (it used to error on the stream instead)
  it('reports not found when the s3 download fails', async () => {
    documentByQuery = () => ({
      type: 'file',
      url: 'myorg-realm-a/only-on-s3.pdf'
    });
    s3IsEnabled.mockReturnValue(true);
    s3DownloadFile.mockRejectedValue(new Error('NoSuchKey'));

    const res = await request(s3App).get('/doc-1');

    expect(res.status).toBe(404);
  });

  it('reports not found when the file is nowhere', async () => {
    documentByQuery = () => ({ type: 'file', url: 'myorg-realm-a/gone.pdf' });

    const res = await request(landlordApp).get('/doc-1');

    expect(res.status).toBe(404);
  });
});

describe('file upload', () => {
  it('stores a valid image locally when s3 is not configured', async () => {
    const filePath = writeUpload('valid-upload.png', PNG_BYTES);
    uploadSetup = (req) => {
      req.file = { path: filePath, mimetype: 'image/png' };
      req.body = { s3Dir: 'myorg-realm-a', fileName: 'valid-upload.png' };
    };

    const res = await request(landlordApp).post('/upload');

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      fileName: 'valid-upload.png',
      key: 'myorg-realm-a/valid-upload.png'
    });
    expect(fs.existsSync(filePath)).toBe(true);
    expect(s3UploadFile).not.toHaveBeenCalled();
  });

  it('rejects and removes a file whose content does not match its type', async () => {
    const filePath = writeUpload('fake-upload.png', HTML_BYTES);
    uploadSetup = (req) => {
      req.file = { path: filePath, mimetype: 'image/png' };
      req.body = { s3Dir: 'myorg-realm-a', fileName: 'fake-upload.png' };
    };

    const res = await request(landlordApp).post('/upload');

    expect(res.status).toBe(422);
    expect(fs.existsSync(filePath)).toBe(false);
  });

  it('uploads to s3 and removes the local file when s3 is configured', async () => {
    const filePath = writeUpload('s3-upload.png', PNG_BYTES);
    uploadSetup = (req) => {
      req.file = { path: filePath, mimetype: 'image/png' };
      req.body = { s3Dir: 'myorg-realm-a', fileName: 's3-upload.png' };
    };
    s3IsEnabled.mockReturnValue(true);
    s3UploadFile.mockResolvedValue({
      fileName: 's3-upload.png',
      key: 'myorg-realm-a/s3-upload.png',
      versionId: 'version-1'
    });

    const res = await request(s3App).post('/upload');

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      fileName: 's3-upload.png',
      key: 'myorg-realm-a/s3-upload.png',
      versionId: 'version-1'
    });
    expect(s3UploadFile).toHaveBeenCalledWith(B2_CONFIG, {
      file: expect.objectContaining({ path: filePath }),
      fileName: 's3-upload.png',
      url: 'myorg-realm-a/s3-upload.png'
    });
    // the local copy is removed once pushed to s3
    expect(fs.existsSync(filePath)).toBe(false);
  });

  it('reports a server error and removes the local file when s3 fails', async () => {
    const filePath = writeUpload('s3-failed-upload.png', PNG_BYTES);
    uploadSetup = (req) => {
      req.file = { path: filePath, mimetype: 'image/png' };
      req.body = { s3Dir: 'myorg-realm-a', fileName: 's3-failed-upload.png' };
    };
    s3IsEnabled.mockReturnValue(true);
    s3UploadFile.mockRejectedValue(new Error('bucket unreachable'));

    const res = await request(s3App).post('/upload');

    expect(res.status).toBe(500);
    expect(fs.existsSync(filePath)).toBe(false);
  });
});

describe('document creation', () => {
  it('rejects an unknown template', async () => {
    templateFixture = null;

    const res = await request(landlordApp)
      .post('/')
      .send({ templateId: 'tpl-404', tenantId: 'tenant-1' });

    expect(res.status).toBe(404);
    expect(createdDocuments).toHaveLength(0);
  });

  it('keeps the version of an uploaded file document', async () => {
    const res = await request(landlordApp).post('/').send({
      type: 'file',
      name: 'scan',
      url: 'myorg-realm-a/scan.pdf',
      mimeType: 'application/pdf',
      versionId: 'version-1'
    });

    expect(res.status).toBe(201);
    expect(createdDocuments).toHaveLength(1);
    expect(createdDocuments[0].url).toEqual('myorg-realm-a/scan.pdf');
    expect(createdDocuments[0].versionId).toEqual('version-1');
  });

  it('resolves company, vat, deposit and signature template values', async () => {
    depositFixture = {
      due: 100,
      refunded: 20,
      remaining: 80,
      dueDate: new Date(2024, 6, 15)
    };
    templateFixture = {
      type: 'text',
      name: 'Contract',
      contents: {
        type: 'doc',
        content: [
          { type: 'template', attrs: { id: '{{landlord.signature}}' } },
          {
            type: 'template',
            attrs: { id: '{{landlord.companyInfo.capital}}' }
          },
          { type: 'template', attrs: { id: '{{tenant.companyInfo.capital}}' } },
          {
            type: 'template',
            attrs: {
              id: '{{properties.total.allInclusiveRentWithVATAmount}}'
            }
          },
          { type: 'template', attrs: { id: '{{lease.terminationDate}}' } },
          { type: 'template', attrs: { id: '{{lease.depositRefundDate}}' } },
          {
            type: 'template',
            attrs: { id: '{{lease.depositRefundDueDate}}' }
          },
          { type: 'template', attrs: { id: '{{current.location}}' } }
        ]
      }
    };
    tenantByQuery = (query) =>
      query.realmId === 'realm-a'
        ? {
            name: 'Acme Corp',
            manager: 'Jane Manager',
            legalForm: 'LLC',
            capital: 5000,
            siret: 'EIN-1',
            rcs: 'DOS-1',
            contacts: [{ contact: 'Jane', email: 'jane@acme.com', phone: '' }],
            properties: [
              {
                rent: 100,
                expenses: [{ amount: 10 }],
                property: { surface: 10 },
                propertyId: {
                  name: 'Flat',
                  description: '',
                  type: 'flat',
                  surface: 10,
                  phone: '',
                  address: {},
                  digicode: '',
                  price: 100
                }
              }
            ],
            rents: [],
            discount: 50,
            isVat: true,
            vatRatio: 0.2,
            guaranty: 100,
            guarantyPaybackDate: new Date(2024, 5, 1),
            beginDate: new Date(2024, 0, 1),
            endDate: new Date(2024, 11, 31),
            terminationDate: new Date(2024, 5, 30)
          }
        : null;

    const res = await request(richApp)
      .post('/')
      .send({ templateId: 'tpl-1', tenantId: 'tenant-1', leaseId: 'lease-1' });

    expect(res.status).toBe(201);
    expect(createdDocuments).toHaveLength(1);
    const [
      signatureNode,
      landlordCapitalNode,
      tenantCapitalNode,
      totalNode,
      terminationNode,
      refundDateNode,
      refundDueDateNode,
      locationNode
    ] = createdDocuments[0].contents.content;

    expect(signatureNode.type).toEqual('image');
    expect(signatureNode.attrs.src).toEqual(
      `/documents/signature/${encodeURIComponent('myorg-realm-a/sig.png')}`
    );
    expect(signatureNode.attrs.alt).toEqual('Landlord signature');
    expect(landlordCapitalNode).toEqual({ type: 'text', text: 'C:10000' });
    expect(tenantCapitalNode).toEqual({ type: 'text', text: 'C:5000' });
    // rent 100 - discount 50 + expenses 10 + vat 20% of 60
    expect(totalNode).toEqual({ type: 'text', text: 'C:72' });
    expect(terminationNode).toEqual({ type: 'text', text: 'June 30, 2024' });
    expect(refundDateNode).toEqual({ type: 'text', text: 'June 1, 2024' });
    expect(refundDueDateNode).toEqual({ type: 'text', text: 'July 15, 2024' });
    expect(locationNode).toEqual({ type: 'text', text: 'Springfield' });
  });
});

describe('document update', () => {
  it('rejects an update without a document id', async () => {
    const res = await request(landlordApp).patch('/').send({ type: 'text' });

    expect(res.status).toBe(422);
  });

  it('rejects updates of non text documents', async () => {
    const res = await request(landlordApp)
      .patch('/')
      .send({ _id: 'doc-1', type: 'file' });

    expect(res.status).toBe(405);
  });

  it('updates a text document within the organization', async () => {
    findOneAndUpdateResult = { _id: 'doc-1', type: 'text' };

    const res = await request(landlordApp)
      .patch('/')
      .send({ _id: 'doc-1', type: 'text', html: '<p>updated</p>' });

    expect(res.status).toBe(201);
    expect(capturedUpdate.query).toEqual({ _id: 'doc-1', realmId: 'realm-a' });
    // the update cannot move the document to another realm
    expect(capturedUpdate.update.$set.realmId).toEqual('realm-a');
    expect(capturedUpdate.options).toEqual({ new: true });
  });

  it('reports not found for an unknown document', async () => {
    findOneAndUpdateResult = null;

    const res = await request(landlordApp)
      .patch('/')
      .send({ _id: 'doc-404', type: 'text' });

    expect(res.status).toBe(404);
  });
});

describe('document deletion', () => {
  it('removes owned files locally and from s3, scoped to the realm', async () => {
    const ownedPath = writeUpload('to-delete.pdf', '%PDF-1.4');
    documentsList = [
      {
        type: 'file',
        url: 'myorg-realm-a/to-delete.pdf',
        versionId: 'v1'
      },
      { type: 'file', url: 'victim-realm-b/foreign.pdf', versionId: 'v2' },
      { type: 'text' }
    ];
    s3IsEnabled.mockReturnValue(true);

    const res = await request(s3App).delete('/doc-1,doc-2,doc-3');

    expect(res.status).toBe(204);
    // the owned file is unlinked, the foreign one never touched
    expect(fs.existsSync(ownedPath)).toBe(false);
    expect(s3DeleteFiles).toHaveBeenCalledWith(B2_CONFIG, [
      { url: 'myorg-realm-a/to-delete.pdf', versionId: 'v1' },
      { url: 'victim-realm-b/foreign.pdf', versionId: 'v2' }
    ]);
    expect(capturedDeleteManyQuery).toEqual({
      _id: { $in: ['doc-1', 'doc-2', 'doc-3'] },
      realmId: 'realm-a'
    });
  });

  it('still deletes the documents when the s3 cleanup fails', async () => {
    documentsList = [{ type: 'file', url: 'myorg-realm-a/gone.pdf' }];
    s3IsEnabled.mockReturnValue(true);
    s3DeleteFiles.mockRejectedValue(new Error('bucket unreachable'));

    const res = await request(s3App).delete('/doc-1');

    expect(res.status).toBe(204);
  });

  it('reports not found when the deletion is not acknowledged', async () => {
    deleteManyResult = { acknowledged: false };

    const res = await request(landlordApp).delete('/doc-1');

    expect(res.status).toBe(404);
  });
});

describe('signature files', () => {
  it('serves an owned signature from disk with its content type', async () => {
    writeUpload('sig.png', PNG_BYTES);

    const res = await request(landlordApp).get(
      `/signature/${encodeURIComponent('myorg-realm-a/sig.png')}`
    );

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('image/png');
    expect(res.body.equals(PNG_BYTES)).toBe(true);
  });

  it('serves unknown extensions as plain downloads', async () => {
    writeUpload('sig.bin', 'binary-signature');

    const res = await request(landlordApp).get(
      `/signature/${encodeURIComponent('myorg-realm-a/sig.bin')}`
    );

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/octet-stream');
  });

  it('reports not found when the s3 signature download fails', async () => {
    s3IsEnabled.mockReturnValue(true);
    s3DownloadFile.mockRejectedValue(new Error('NoSuchKey'));

    const res = await request(s3App).get(
      `/signature/${encodeURIComponent('myorg-realm-a/remote-sig.png')}`
    );

    expect(res.status).toBe(404);
  });

  it('falls back to s3 when the signature is not on disk', async () => {
    s3IsEnabled.mockReturnValue(true);
    s3DownloadFile.mockReturnValue({ pipe: (res) => res.end('remote-sig') });

    const res = await request(s3App).get(
      `/signature/${encodeURIComponent('myorg-realm-a/remote-sig.png')}`
    );

    expect(res.status).toBe(200);
    expect(res.text).toEqual('remote-sig');
    expect(s3DownloadFile).toHaveBeenCalledWith(
      B2_CONFIG,
      'myorg-realm-a/remote-sig.png'
    );
  });

  it('deletes an owned signature locally and from s3', async () => {
    const sigPath = writeUpload('sig-to-delete.png', PNG_BYTES);
    s3IsEnabled.mockReturnValue(true);

    const res = await request(s3App).delete(
      `/signature/${encodeURIComponent('myorg-realm-a/sig-to-delete.png')}`
    );

    expect(res.status).toBe(204);
    expect(fs.existsSync(sigPath)).toBe(false);
    expect(s3DeleteFiles).toHaveBeenCalledWith(B2_CONFIG, [
      { url: 'myorg-realm-a/sig-to-delete.png' }
    ]);
  });
});
