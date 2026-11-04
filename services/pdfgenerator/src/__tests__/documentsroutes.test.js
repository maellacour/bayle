import express from 'express';
import fs from 'fs';
import { jest } from '@jest/globals';
import os from 'os';
import path from 'path';
import request from 'supertest';

const UPLOADS_DIRECTORY = path.join(os.tmpdir(), 'mre-doc-routes-uploads');

let tenantByQuery;
let documentByQuery;
let templateFixture;
let createdDocuments;

const pdfGenerate = jest.fn();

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
      find: jest.fn(async () => []),
      create: jest.fn(async (doc) => {
        createdDocuments.push(doc);
        return doc;
      }),
      findOneAndUpdate: jest.fn(async () => null),
      deleteMany: jest.fn(async () => ({ acknowledged: true }))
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
    depositInfo: () => ({ due: 0, refunded: 0, remaining: 0, dueDate: null }),
    retainedAmount: () => 0
  },
  Format: {
    formatCurrency: (locale, currency, value) => String(value),
    formatNumber: (locale, value) => String(value)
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
  isEnabled: () => false,
  downloadFile: jest.fn(),
  deleteFiles: jest.fn(),
  uploadFile: jest.fn()
}));
jest.unstable_mockModule('../utils/uploadmiddelware.js', () => ({
  default: () => (req, res, next) => next()
}));

const { default: documentsRouterFactory } = await import(
  '../routes/documents.js'
);
const documentsRouter = documentsRouterFactory();

const realmA = {
  _id: 'realm-a',
  name: 'My Org',
  locale: 'en',
  currency: 'EUR',
  contacts: [],
  addresses: [],
  companyInfo: null,
  signature: '',
  thirdParties: {}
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

const landlordApp = makeApp({
  user: { type: 'user', email: 'landlord@a.com', role: 'administrator' },
  realm: realmA
});
// a tenant cookie session: checkOrganization leaves req.realm unset
const tenantApp = makeApp({
  user: { type: 'user', email: 'tenant@x.com', role: 'tenant' }
});

const generatedPdf = path.join(os.tmpdir(), 'mre-doc-routes-generated.pdf');

beforeAll(() => {
  fs.writeFileSync(generatedPdf, '%PDF-1.4 generated');
  fs.mkdirSync(path.join(UPLOADS_DIRECTORY, 'myorg-realm-a'), {
    recursive: true
  });
  fs.writeFileSync(
    path.join(UPLOADS_DIRECTORY, 'myorg-realm-a', 'doc.pdf'),
    '%PDF-1.4 stored'
  );
});

beforeEach(() => {
  tenantByQuery = () => null;
  documentByQuery = () => null;
  templateFixture = null;
  createdDocuments = [];
  pdfGenerate.mockReset();
  pdfGenerate.mockResolvedValue(generatedPdf);
});

describe('document generation route', () => {
  it('generates within the landlord organization', async () => {
    const res = await request(landlordApp).get('/invoice/tenant-1/2024010100');

    expect(res.status).toBe(200);
    expect(pdfGenerate).toHaveBeenCalledWith(
      'invoice',
      expect.objectContaining({
        id: 'tenant-1',
        term: '2024010100',
        organizationId: 'realm-a'
      })
    );
  });

  it('lets a tenant generate a document about their own record', async () => {
    tenantByQuery = (query) =>
      query._id === 'tenant-1' &&
      query['contacts.email'].test('tenant@x.com') &&
      !query['contacts.email'].test('other@x.com')
        ? { _id: 'tenant-1', realmId: 'realm-b' }
        : null;

    const res = await request(tenantApp).get('/invoice/tenant-1/2024010100');

    expect(res.status).toBe(200);
    // the organization comes from the tenant record, never from a header
    expect(pdfGenerate).toHaveBeenCalledWith(
      'invoice',
      expect.objectContaining({ organizationId: 'realm-b' })
    );
  });

  // regression: the route accepted any tenant id with no realm check
  it('rejects a tenant generating a document about someone else', async () => {
    tenantByQuery = () => null;

    const res = await request(tenantApp).get(
      '/invoice/other-realm-tenant/2024010100'
    );

    expect(res.status).toBe(404);
    expect(pdfGenerate).not.toHaveBeenCalled();
  });

  it('rejects a session with no resolved organization', async () => {
    const roleLessApp = makeApp({
      user: { type: 'user', email: 'ghost@x.com' }
    });

    const res = await request(roleLessApp).get('/invoice/tenant-1/2024010100');

    expect(res.status).toBe(404);
    expect(pdfGenerate).not.toHaveBeenCalled();
  });
});

describe('landlord-only document routes', () => {
  // regression: tenant sessions could list, modify and delete documents of
  // an arbitrary organization named in a header
  it('rejects tenant sessions on every other route', async () => {
    expect((await request(tenantApp).get('/')).status).toBe(403);
    expect((await request(tenantApp).get('/some-document-id')).status).toBe(
      403
    );
    // signature keys travel URL-encoded as a single path segment
    const key = encodeURIComponent('myorg-realm-a/sig.png');
    expect((await request(tenantApp).get(`/signature/${key}`)).status).toBe(
      403
    );
    expect((await request(tenantApp).delete(`/signature/${key}`)).status).toBe(
      403
    );
    expect((await request(tenantApp).post('/').send({})).status).toBe(403);
    expect((await request(tenantApp).patch('/').send({})).status).toBe(403);
    expect((await request(tenantApp).delete('/ids')).status).toBe(403);
  });
});

describe('signature file routes', () => {
  it('rejects a key owned by another organization', async () => {
    const res = await request(landlordApp).get(
      `/signature/${encodeURIComponent('victim-realm-b/signature.png')}`
    );
    expect(res.status).toBe(422);

    const del = await request(landlordApp).delete(
      `/signature/${encodeURIComponent('victim-realm-b/signature.png')}`
    );
    expect(del.status).toBe(422);
  });

  it('accepts a key of the own organization', async () => {
    // the file does not exist and s3 is disabled: passing the ownership
    // check ends in 404, not 422
    const res = await request(landlordApp).get(
      `/signature/${encodeURIComponent('myorg-realm-a/missing.png')}`
    );
    expect(res.status).toBe(404);
  });
});

describe('document download route', () => {
  it('serves an owned file as a plain download', async () => {
    documentByQuery = (query) =>
      query._id === 'doc-1' && query.realmId === 'realm-a'
        ? { type: 'file', url: 'myorg-realm-a/doc.pdf' }
        : null;

    const res = await request(landlordApp).get('/doc-1');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/octet-stream');
    expect(res.headers['content-disposition']).toEqual('attachment');
  });

  // regression: a document of the own realm could point its url into
  // another organization's upload folder
  it('refuses to serve a file outside the organization folder', async () => {
    documentByQuery = () => ({
      type: 'file',
      url: 'victim-realm-b/secret.pdf'
    });

    const res = await request(landlordApp).get('/doc-1');

    expect(res.status).toBe(422);
  });

  it('refuses to create a file document pointing at a foreign folder', async () => {
    const res = await request(landlordApp)
      .post('/')
      .send({ type: 'file', name: 'x', url: 'victim-realm-b/secret.pdf' });

    expect(res.status).toBe(422);
    expect(createdDocuments).toHaveLength(0);
  });
});

describe('text document creation from a template', () => {
  it('resolves field markers without executing template syntax', async () => {
    templateFixture = {
      type: 'text',
      name: 'Contract',
      contents: {
        type: 'doc',
        content: [
          { type: 'template', attrs: { id: '{{tenant.name}}' } },
          { type: 'template', attrs: { id: '{{#each tenant}}x{{/each}}' } }
        ]
      }
    };
    tenantByQuery = (query) =>
      query.realmId === 'realm-a'
        ? {
            name: 'John Tenant',
            contacts: [{ contact: 'John', email: 'j@x.com', phone: '' }],
            properties: [
              {
                rent: 100,
                expenses: [],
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
            guaranty: 0,
            beginDate: new Date('2024-01-01'),
            endDate: new Date('2024-12-31')
          }
        : null;

    const res = await request(landlordApp)
      .post('/')
      .send({ templateId: 'tpl-1', tenantId: 'tenant-1', leaseId: 'lease-1' });

    expect(res.status).toBe(201);
    expect(createdDocuments).toHaveLength(1);
    const [markerNode, injectionNode] = createdDocuments[0].contents.content;
    expect(markerNode).toEqual({ type: 'text', text: 'John Tenant' });
    // the handlebars-style payload resolves to nothing instead of running
    expect(injectionNode).toEqual({ type: 'text', text: ' ' });
  });
});
