import express from 'express';
import request from 'supertest';
import { vi } from 'vitest';

const needAccessToken = vi.fn(() => (req, res, next) => next());
const checkOrganization = vi.fn(() => (req, res, next) => next());

vi.doMock('@bayle/common', () => ({
  Middlewares: {
    needAccessToken,
    checkOrganization,
    notRoles: (roles) => (req, res, next) => {
      if (req.user && roles.includes(req.user.role)) {
        return res.sendStatus(403);
      }
      next();
    }
  },
  Service: {
    getInstance: () => ({
      envConfig: { getValues: () => ({ ACCESS_TOKEN_SECRET: 'secret-token' }) }
    })
  }
}));
vi.doMock('../routes/documents.js', () => ({
  default: () => (req, res) => res.status(200).json({ router: 'documents' })
}));
vi.doMock('../routes/templates.js', () => ({
  default: () => (req, res) => res.status(200).json({ router: 'templates' })
}));

const { default: routes } = await import('../routes/index.js');

const makeApp = ({ user, realm }) => {
  const app = express();
  app.use((req, res, next) => {
    req.user = user;
    if (realm) {
      req.realm = realm;
    }
    next();
  });
  app.use(routes());
  return app;
};

const landlordApp = makeApp({
  user: { role: 'administrator' },
  realm: { _id: 'realm-a' }
});
const tenantApp = makeApp({ user: { role: 'tenant' } });
// checkOrganization let the session through without resolving req.realm
const realmlessApp = makeApp({ user: { role: 'administrator' } });

describe('pdfgenerator api routes', () => {
  it('guards the api with the access token secret', () => {
    expect(needAccessToken).toHaveBeenCalledWith('secret-token');
    expect(checkOrganization).toHaveBeenCalled();
  });

  it('mounts templates and documents for a landlord member', async () => {
    const templatesRes = await request(landlordApp).get(
      '/pdfgenerator/templates/fields'
    );
    expect(templatesRes.status).toBe(200);
    expect(templatesRes.body).toEqual({ router: 'templates' });

    const documentsRes = await request(landlordApp).get(
      '/pdfgenerator/documents'
    );
    expect(documentsRes.status).toBe(200);
    expect(documentsRes.body).toEqual({ router: 'documents' });
  });

  it('rejects tenant sessions on templates but not on documents', async () => {
    const templatesRes = await request(tenantApp).get(
      '/pdfgenerator/templates/fields'
    );
    expect(templatesRes.status).toBe(403);

    // documents handle the tenant case themselves
    const documentsRes = await request(tenantApp).get(
      '/pdfgenerator/documents'
    );
    expect(documentsRes.status).toBe(200);
    expect(documentsRes.body).toEqual({ router: 'documents' });
  });

  it('rejects templates access without a resolved organization', async () => {
    const templatesRes = await request(realmlessApp).get(
      '/pdfgenerator/templates/fields'
    );
    expect(templatesRes.status).toBe(404);

    const documentsRes = await request(realmlessApp).get(
      '/pdfgenerator/documents'
    );
    expect(documentsRes.status).toBe(200);
  });
});
