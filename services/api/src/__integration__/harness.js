// Starts the landlord api as production assembles it (Service bootstrap:
// request parsers, mongo sanitizer, the real auth and organization
// middlewares, error handler) on a database of its own, without listening:
// supertest drives the express app directly.
import {
  Collections,
  EnvironmentConfig,
  Middlewares,
  Service
} from '@bayle/common';
import { fileURLToPath } from 'url';
import i18n from 'i18n';
import jwt from 'jsonwebtoken';
import path from 'path';
import { randomUUID } from 'crypto';
import request from 'supertest';
import routes from '../routes.js';

export const ACCESS_TOKEN_SECRET = 'integration-access-token-secret';
// the api serves its routes under /api/v2 (the gateway's API_URL ends with it)
export const API = '/api/v2';

// as src/index.js configures it at startup
i18n.configure({
  locales: ['en', 'fr-FR', 'pt-BR', 'de-DE', 'es-CO'],
  directory: path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '../locales'
  ),
  updateFiles: false
});

export async function startApi() {
  const service = Service.getInstance(
    new EnvironmentConfig({
      MONGO_URL: `${process.env.IT_MONGO_URL}/it_${randomUUID().replaceAll('-', '')}`,
      ACCESS_TOKEN_SECRET,
      // encrypts the organizations' third-party secrets
      CIPHER_KEY: 'integration-cipher-key',
      // nothing listens there: calls to the other services fail fast
      EMAILER_URL: 'http://127.0.0.1:9/emailer',
      PDFGENERATOR_URL: 'http://127.0.0.1:9/pdfgenerator'
    })
  );
  await service.init({ name: 'api', useMongo: true, useAxios: true });
  await service.mongoClient.connect();
  service.expressServer.use(routes());
  service.expressServer.use(Middlewares.errorHandler);

  return {
    app: service.expressServer,
    async stop() {
      await Collections.Realm.db.dropDatabase();
      await service.mongoClient.disconnect();
    }
  };
}

// An http client acting as the account `email` on the organization `realmId`
function clientFor(app, email, realmId) {
  const token = jwt.sign({ account: { email } }, ACCESS_TOKEN_SECRET, {
    expiresIn: '5m'
  });

  const withAuth = (req, organizationId = realmId) =>
    req
      .set('authorization', `Bearer ${token}`)
      .set('organizationid', organizationId);

  return {
    realmId,
    email,
    get: (url, organizationId) =>
      withAuth(request(app).get(API + url), organizationId),
    post: (url, body, organizationId) =>
      withAuth(request(app).post(API + url), organizationId).send(body),
    patch: (url, body, organizationId) =>
      withAuth(request(app).patch(API + url), organizationId).send(body),
    delete: (url, organizationId) =>
      withAuth(request(app).delete(API + url), organizationId)
  };
}

// An organization with one administrator, and an http client acting as that
// administrator on that organization.
export async function createLandlord(app, name) {
  const email = `${name}@example.com`;
  const realm = await Collections.Realm.create({
    name,
    members: [{ name, email, role: 'administrator', registered: true }],
    locale: 'en',
    currency: 'EUR'
  });
  return clientFor(app, email, String(realm._id));
}

// Another member of the landlord's organization, with the given role.
export async function addMember(app, landlord, name, role) {
  const email = `${name}@example.com`;
  await Collections.Realm.updateOne(
    { _id: landlord.realmId },
    { $push: { members: { name, email, role, registered: true } } }
  );
  return clientFor(app, email, landlord.realmId);
}
