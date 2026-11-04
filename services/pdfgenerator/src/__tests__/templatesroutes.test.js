import express from 'express';
import { fileURLToPath } from 'url';
import { jest } from '@jest/globals';
import path from 'path';
import request from 'supertest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// the real templates directory: /fields is read from fields.json at startup
const TEMPLATES_DIRECTORY = path.join(__dirname, '..', '..', 'templates');

let templateCalls;

jest.unstable_mockModule('@bayle/common', () => ({
  Collections: {
    Template: {
      find: jest.fn(async (query) => {
        templateCalls.push({ op: 'find', query });
        return [];
      }),
      findOne: jest.fn(async (query) => {
        templateCalls.push({ op: 'findOne', query });
        return null;
      }),
      create: jest.fn(async (doc) => {
        templateCalls.push({ op: 'create', doc });
        return doc;
      }),
      findOneAndReplace: jest.fn(async (query, doc) => {
        templateCalls.push({ op: 'replace', query, doc });
        return doc;
      }),
      deleteMany: jest.fn(async (query) => {
        templateCalls.push({ op: 'deleteMany', query });
        return { acknowledged: true };
      })
    }
  },
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
  },
  Middlewares: {
    asyncWrapper: (handler) => (req, res, next) =>
      handler(req, res, next).catch(next)
  },
  Service: {
    getInstance: () => ({
      envConfig: { getValues: () => ({ TEMPLATES_DIRECTORY }) }
    })
  },
  ServiceError: class ServiceError extends Error {
    constructor(message, status) {
      super(message);
      this.status = status;
    }
  }
}));

const { default: templatesRouterFactory } = await import(
  '../routes/templates.js'
);

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  req.realm = { _id: 'realm-a' };
  req.headers.organizationid = 'realm-a';
  next();
});
app.use(templatesRouterFactory());
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) =>
  res.status(err.status || 500).json({ error: err.message })
);

const textTemplate = {
  name: 'Contract',
  type: 'text',
  contents: { type: 'doc' },
  html: '<p></p>'
};

describe('template routes', () => {
  beforeEach(() => {
    templateCalls = [];
  });

  it('serves the template fields catalog', async () => {
    const res = await request(app).get('/fields');

    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body[0]._id).toBeDefined();
    expect(res.body[0].marker).toMatch(/^\{\{.*\}\}$/);
  });

  it('scopes every operation to the caller organization', async () => {
    await request(app).get('/');
    await request(app).get('/template-1');
    await request(app).post('/').send(textTemplate);
    await request(app)
      .patch('/')
      .send({ ...textTemplate, _id: 'template-1' });
    await request(app).delete('/template-1,template-2');

    expect(templateCalls[0].query).toEqual({ realmId: 'realm-a' });
    expect(templateCalls[1].query).toEqual({
      _id: 'template-1',
      realmId: 'realm-a'
    });
    expect(templateCalls[2].doc.realmId).toEqual('realm-a');
    expect(templateCalls[3].query).toEqual({
      _id: 'template-1',
      realmId: 'realm-a'
    });
    // the replacement document cannot move the template to another realm
    expect(templateCalls[3].doc.realmId).toEqual('realm-a');
    expect(templateCalls[4].query).toEqual({
      _id: { $in: ['template-1', 'template-2'] },
      realmId: 'realm-a'
    });
  });

  it('rejects incomplete templates', async () => {
    const res = await request(app).post('/').send({ name: 'no type' });

    expect(res.status).toBe(422);
    expect(templateCalls).toHaveLength(0);
  });
});
