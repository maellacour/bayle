/* eslint-env node, mocha */
import { jest } from '@jest/globals';

const REALM_ID = 'realm-1';
const PROPERTY_ID = 'prop-1';
const TENANT_ID = '507f1f77bcf86cd799439011';

let dbProperties;
let dbAggregated; // tenants returned by _fetchTenants' aggregation
let dbFoundTenants; // tenants returned by Tenant.find
let dbDocuments;
let originalTenant;
let createdTenant;
let updatedTenant;
let findCalls;
let deleteManyCalls;
let deleteManyError;
let session;

const lean = (data) => ({ lean: () => Promise.resolve(data) });

const Collections = {
  ObjectId: (id) => id,
  Property: { find: () => lean(dbProperties) },
  Lease: { findOne: () => lean(null) },
  Tenant: {
    create: (doc) => {
      createdTenant = doc;
      return Promise.resolve({ _id: TENANT_ID });
    },
    findOne: () => lean(originalTenant),
    updateOne: (filter, doc) => {
      updatedTenant = doc;
      return Promise.resolve({ modifiedCount: 1 });
    },
    find: (filter) => {
      findCalls.push(filter);
      const result = Promise.resolve(dbFoundTenants);
      result.lean = () => Promise.resolve(dbFoundTenants);
      return result;
    },
    deleteMany: (filter) => {
      deleteManyCalls.push(filter);
      if (deleteManyError) {
        return Promise.reject(deleteManyError);
      }
      return Promise.resolve({ deletedCount: dbFoundTenants.length });
    },
    aggregate: () => Promise.resolve(dbAggregated),
    populate: () => Promise.resolve()
  },
  Document: { find: () => Promise.resolve(dbDocuments) },
  startSession: async () => session
};

jest.unstable_mockModule('@bayle/common', () => ({
  Collections,
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
  },
  Service: {
    getInstance: () => ({
      envConfig: { getValues: () => ({ PDFGENERATOR_URL: 'http://pdf.test' }) }
    })
  },
  ServiceError: class ServiceError extends Error {
    constructor(message, statusCode) {
      super(message);
      this.statusCode = statusCode;
    }
  }
}));

const axiosDelete = jest.fn().mockResolvedValue({});
jest.unstable_mockModule('axios', () => ({
  default: { get: jest.fn(), delete: axiosDelete }
}));

// Keep the assertions on what reaches the database, not on the view model.
jest.unstable_mockModule('../../managers/frontdata.js', () => ({
  toOccupantData: (occupant) => occupant
}));

const OccupantManager = await import('../../managers/occupantmanager.js');

const makeReq = (over = {}) => ({
  realm: { _id: REALM_ID },
  params: {},
  headers: { authorization: 'Bearer x', 'accept-language': 'en' },
  body: {},
  ...over
});

const makeRes = () => ({ json: jest.fn(), sendStatus: jest.fn() });

beforeEach(() => {
  dbProperties = [
    {
      _id: PROPERTY_ID,
      name: 'Studio',
      type: 'apartment',
      price: 500,
      expense: 50
    }
  ];
  dbAggregated = [{ _id: TENANT_ID }];
  dbFoundTenants = [];
  dbDocuments = [];
  originalTenant = null;
  createdTenant = undefined;
  updatedTenant = undefined;
  findCalls = [];
  deleteManyCalls = [];
  deleteManyError = undefined;
  session = {
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(async () => {}),
    abortTransaction: jest.fn(async () => {}),
    endSession: jest.fn()
  };
  jest.clearAllMocks();
});

describe('occupantmanager.add', () => {
  it('rejects a tenant without a name', async () => {
    await expect(
      OccupantManager.add(
        makeReq({ body: { beginDate: '01/01/2026' } }),
        makeRes()
      )
    ).rejects.toMatchObject({ statusCode: 422 });
  });

  it('names a company tenant after the company', async () => {
    await OccupantManager.add(
      makeReq({
        body: { isCompany: true, company: 'ACME', manager: 'John' }
      }),
      makeRes()
    );

    expect(createdTenant.name).toBe('ACME');
    expect(createdTenant.realmId).toBe(REALM_ID);
  });

  it('defaults an individual name to the manager and clears company fields', async () => {
    await OccupantManager.add(
      makeReq({
        body: { isCompany: false, manager: 'John', siret: 'spoofed' }
      }),
      makeRes()
    );

    expect(createdTenant.name).toBe('John');
    expect(createdTenant.siret).toBeNull();
    expect(createdTenant.rents).toEqual([]);
  });

  it('fills rent and expenses from the property when the request omits them', async () => {
    await OccupantManager.add(
      makeReq({
        body: {
          name: 'Alice',
          beginDate: '01/01/2026',
          endDate: '31/12/2026',
          properties: [
            {
              propertyId: PROPERTY_ID,
              entryDate: '01/01/2026',
              exitDate: '31/12/2026'
            }
          ]
        }
      }),
      makeRes()
    );

    const [property] = createdTenant.properties;
    expect(property.rent).toBe(500);
    expect(property.expenses).toEqual([
      { title: 'general expense', amount: 50 }
    ]);
    expect(createdTenant.rents).toHaveLength(12);
  });

  it('parses the expense date windows sent with the properties', async () => {
    await OccupantManager.add(
      makeReq({
        body: {
          name: 'Alice',
          beginDate: '01/01/2026',
          endDate: '31/12/2026',
          properties: [
            {
              propertyId: PROPERTY_ID,
              rent: 500,
              entryDate: '01/01/2026',
              exitDate: '31/12/2026',
              expenses: [
                {
                  title: 'charges',
                  amount: 10,
                  beginDate: '01/02/2026',
                  endDate: '30/11/2026'
                }
              ]
            }
          ]
        }
      }),
      makeRes()
    );

    const [expense] = createdTenant.properties[0].expenses;
    expect(expense.beginDate).toEqual(new Date(2026, 1, 1));
    expect(expense.endDate).toEqual(new Date(2026, 10, 30));
  });

  it('rejects a contract it cannot build', async () => {
    await expect(
      OccupantManager.add(
        makeReq({
          body: {
            name: 'Alice',
            // begin after end: the engine refuses to generate the schedule
            beginDate: '31/12/2026',
            endDate: '01/01/2026',
            properties: [
              {
                propertyId: PROPERTY_ID,
                rent: 500,
                entryDate: '31/12/2026',
                exitDate: '01/01/2026'
              }
            ]
          }
        }),
        makeRes()
      )
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe('occupantmanager.update', () => {
  const storedTenant = () => ({
    _id: TENANT_ID,
    realmId: REALM_ID,
    name: 'Alice',
    frequency: 'months',
    beginDate: new Date(2026, 0, 1),
    endDate: new Date(2026, 11, 31),
    discount: 0,
    vatRatio: 0,
    rents: [],
    documents: [{ name: 'lease.pdf' }],
    properties: [
      {
        propertyId: PROPERTY_ID,
        rent: 500,
        entryDate: new Date(2026, 0, 1),
        exitDate: new Date(2026, 11, 31),
        expenses: [],
        property: { _id: PROPERTY_ID, name: 'Studio' }
      }
    ]
  });

  it('rejects an update without a name', async () => {
    await expect(
      OccupantManager.update(
        makeReq({ params: { id: TENANT_ID }, body: {} }),
        makeRes()
      )
    ).rejects.toMatchObject({ statusCode: 422 });
  });

  it('responds 404 when the tenant is not in the realm', async () => {
    originalTenant = null;

    await expect(
      OccupantManager.update(
        makeReq({ params: { id: TENANT_ID }, body: { name: 'Alice' } }),
        makeRes()
      )
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  // regression: the update document spread the raw body, so its realmId
  // moved the tenant to another organization
  it('keeps the tenant in the caller realm', async () => {
    originalTenant = storedTenant();

    await OccupantManager.update(
      makeReq({
        params: { id: TENANT_ID },
        body: {
          name: 'Alice',
          realmId: 'evil-realm',
          beginDate: '01/01/2026',
          endDate: '31/12/2026',
          properties: [
            {
              propertyId: PROPERTY_ID,
              rent: 500,
              entryDate: '01/01/2026',
              exitDate: '31/12/2026'
            }
          ]
        }
      }),
      makeRes()
    );

    expect(updatedTenant.realmId).toBe(REALM_ID);
  });

  it('keeps the stored documents and applies vat and discount overrides', async () => {
    originalTenant = storedTenant();

    await OccupantManager.update(
      makeReq({
        params: { id: TENANT_ID },
        body: {
          name: 'Alice',
          beginDate: '01/01/2026',
          endDate: '31/12/2026',
          vatRatio: 0.2,
          discount: 100,
          properties: [
            {
              propertyId: PROPERTY_ID,
              rent: 500,
              entryDate: '01/01/2026',
              exitDate: '31/12/2026'
            }
          ]
        }
      }),
      makeRes()
    );

    expect(updatedTenant.documents).toEqual([{ name: 'lease.pdf' }]);
    expect(updatedTenant.rents).toHaveLength(12);
    // the regenerated schedule reflects the new vat and discount
    expect(updatedTenant.rents[0].total.vat).toBeCloseTo(80);
    expect(updatedTenant.rents[0].total.discount).toBe(100);
    // the embedded property snapshot was restored from the stored tenant
    expect(updatedTenant.properties[0].property._id).toBe(PROPERTY_ID);
  });

  it('rejects a modification the engine cannot apply', async () => {
    originalTenant = storedTenant();

    await expect(
      OccupantManager.update(
        makeReq({
          params: { id: TENANT_ID },
          body: {
            name: 'Alice',
            beginDate: '01/01/2026',
            endDate: '31/12/2026',
            // termination before the contract begins
            terminationDate: '01/01/2025',
            properties: [
              {
                propertyId: PROPERTY_ID,
                rent: 500,
                entryDate: '01/01/2026',
                exitDate: '31/12/2026'
              }
            ]
          }
        }),
        makeRes()
      )
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('clears the schedule when the contract dates are incomplete', async () => {
    originalTenant = storedTenant();

    await OccupantManager.update(
      makeReq({
        params: { id: TENANT_ID },
        body: {
          name: 'Alice',
          properties: [],
          rents: [{ payments: [], discounts: [] }]
        }
      }),
      makeRes()
    );

    expect(updatedTenant.rents).toEqual([]);
  });
});

describe('occupantmanager.remove', () => {
  const removableTenant = (over = {}) => ({
    _id: TENANT_ID,
    realmId: REALM_ID,
    name: 'Alice',
    rents: [{ payments: [], discounts: [] }],
    ...over
  });

  it('responds 404 when no tenant matches', async () => {
    dbFoundTenants = [];

    await expect(
      OccupantManager.remove(makeReq({ params: { ids: TENANT_ID } }), makeRes())
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('refuses to remove a tenant with paid rents', async () => {
    dbFoundTenants = [
      removableTenant({
        rents: [{ payments: [{ amount: 100 }], discounts: [] }]
      })
    ];

    await expect(
      OccupantManager.remove(makeReq({ params: { ids: TENANT_ID } }), makeRes())
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(deleteManyCalls).toHaveLength(0);
  });

  it('removes the tenants and their documents in a transaction', async () => {
    dbFoundTenants = [removableTenant()];
    dbDocuments = [{ _id: 'doc-1' }, { _id: 'doc-2' }];
    const res = makeRes();

    await OccupantManager.remove(makeReq({ params: { ids: TENANT_ID } }), res);

    expect(axiosDelete).toHaveBeenCalledWith(
      'http://pdf.test/documents/doc-1,doc-2',
      expect.objectContaining({
        headers: expect.objectContaining({ organizationid: REALM_ID })
      })
    );
    expect(deleteManyCalls[0]).toEqual({
      realmId: REALM_ID,
      _id: { $in: [TENANT_ID] }
    });
    expect(session.commitTransaction).toHaveBeenCalled();
    expect(session.endSession).toHaveBeenCalled();
    expect(res.sendStatus).toHaveBeenCalledWith(200);
  });

  it('still removes the tenants when the document service is down', async () => {
    dbFoundTenants = [removableTenant()];
    axiosDelete.mockRejectedValueOnce(new Error('pdfgenerator down'));
    const res = makeRes();

    await OccupantManager.remove(makeReq({ params: { ids: TENANT_ID } }), res);

    expect(deleteManyCalls).toHaveLength(1);
    expect(res.sendStatus).toHaveBeenCalledWith(200);
  });

  it('aborts the transaction when the database removal fails', async () => {
    dbFoundTenants = [removableTenant()];
    deleteManyError = new Error('db down');

    await expect(
      OccupantManager.remove(makeReq({ params: { ids: TENANT_ID } }), makeRes())
    ).rejects.toMatchObject({ statusCode: 500 });
    expect(session.abortTransaction).toHaveBeenCalled();
    expect(session.endSession).toHaveBeenCalled();
  });
});

describe('occupantmanager reads', () => {
  it('all returns every tenant of the realm', async () => {
    dbAggregated = [{ _id: 't1' }, { _id: 't2' }];
    const res = makeRes();

    await OccupantManager.all(makeReq(), res);

    expect(res.json).toHaveBeenCalledWith([{ _id: 't1' }, { _id: 't2' }]);
  });

  it('one returns the requested tenant', async () => {
    dbAggregated = [{ _id: TENANT_ID }];
    const res = makeRes();

    await OccupantManager.one(makeReq({ params: { id: TENANT_ID } }), res);

    expect(res.json).toHaveBeenCalledWith({ _id: TENANT_ID });
  });

  it('flags the required documents the tenant has not provided', async () => {
    dbAggregated = [
      {
        _id: TENANT_ID,
        filesToUpload: [
          { required: true, documents: [] },
          { required: true, documents: [{}] },
          {
            required: true,
            documents: [{ expiryDate: new Date(2020, 0, 1) }]
          },
          { requiredOnceContractTerminated: true, documents: [] }
        ]
      }
    ];
    const res = makeRes();

    await OccupantManager.one(makeReq({ params: { id: TENANT_ID } }), res);

    const [tenant] = res.json.mock.calls;
    const missing = tenant[0].filesToUpload.map(({ missing }) => missing);
    // no document, a document without expiry, an expired one, and one only
    // required once the contract is terminated: the last is not flagged on a
    // still-running contract (the terminated guard short-circuits to undefined)
    expect(missing).toEqual([true, false, true, undefined]);
  });

  it('flags terminated-only documents once the contract is terminated', async () => {
    dbAggregated = [
      {
        _id: TENANT_ID,
        terminated: true,
        filesToUpload: [
          { requiredOnceContractTerminated: true, documents: [] },
          { requiredOnceContractTerminated: true, documents: [{}] }
        ]
      }
    ];
    const res = makeRes();

    await OccupantManager.one(makeReq({ params: { id: TENANT_ID } }), res);

    const [tenant] = res.json.mock.calls;
    const missing = tenant[0].filesToUpload.map(({ missing }) => missing);
    // once terminated, the requirement applies: missing when no document
    expect(missing).toEqual([true, false]);
  });

  it('overview splits active from inactive tenants', async () => {
    dbFoundTenants = [
      { endDate: new Date(2020, 0, 1) },
      { endDate: new Date(2099, 0, 1) },
      { endDate: new Date(2099, 0, 1), terminationDate: new Date(2021, 0, 1) }
    ];
    const res = makeRes();

    await OccupantManager.overview(makeReq(), res);

    expect(findCalls[0]).toEqual({ realmId: REALM_ID });
    expect(res.json).toHaveBeenCalledWith({
      countAll: 3,
      countActive: 1,
      countInactive: 2
    });
  });
});
