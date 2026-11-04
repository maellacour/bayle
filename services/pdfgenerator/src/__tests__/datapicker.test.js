import { fileURLToPath } from 'url';
import { jest } from '@jest/globals';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// the real data modules: datapicker dynamically imports data/<template>/index.js
const DATA_DIRECTORY = path.join(__dirname, '..', '..', 'data');
const TEMPLATES_DIRECTORY = path.join(__dirname, '..', '..', 'templates');

let dbTenant;

// Collections.Tenant.findOne(...).populate(...)... awaited
const tenantQuery = () => {
  const query = {
    populate: () => query,
    then: (resolve, reject) => Promise.resolve(dbTenant).then(resolve, reject)
  };
  return query;
};

jest.unstable_mockModule('@bayle/common', () => ({
  Collections: {
    Tenant: { findOne: () => tenantQuery() }
  },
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
          DATA_DIRECTORY,
          TEMPLATES_DIRECTORY,
          UPLOADS_DIRECTORY: '/uploads'
        })
      }
    })
  }
}));

const { default: dataPicker } = await import('../datapicker.js');

describe('datapicker', () => {
  it('loads the data module of the template and returns its data', async () => {
    dbTenant = {
      name: 'John Tenant',
      reference: 'REF1',
      isCompany: false,
      realmId: {
        _id: 'realm-a',
        name: 'Our Organization',
        isCompany: false,
        contacts: [],
        addresses: [],
        signature: ''
      },
      leaseId: { timeRange: 'months' },
      rents: [],
      properties: []
    };

    const data = await dataPicker('invoice', {
      id: 'tenant-1',
      term: '2024010100',
      organizationId: 'realm-a'
    });

    expect(data.fileName).toEqual('John Tenant-2024010100');
    expect(data.tenant.name).toEqual('John Tenant');
    expect(data.landlord.name).toEqual('Our Organization');
    expect(data.cssUrl).toContain('print.css');
  });

  it('propagates the data module errors', async () => {
    dbTenant = null;

    await expect(
      dataPicker('invoice', {
        id: 'tenant-1',
        term: '2024010100',
        organizationId: 'realm-a'
      })
    ).rejects.toThrow('tenant tenant-1 not found');
  });
});
