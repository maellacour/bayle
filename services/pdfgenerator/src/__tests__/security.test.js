import {
  caseInsensitiveExactMatch,
  isOwnedRealmKey,
  resolveTemplateMarker
} from '../utils/index.js';
import { jest } from '@jest/globals';

let dbTenant;
let capturedFilter;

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
    Tenant: {
      findOne: (filter) => {
        capturedFilter = filter;
        return tenantQuery();
      }
    }
  },
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
  },
  Service: {
    getInstance: () => ({
      envConfig: { getValues: () => ({ UPLOADS_DIRECTORY: '/uploads' }) }
    })
  }
}));

const { getRentsData } = await import('../../data/index.js');

const makeDbTenant = (landlord) => ({
  name: 'John Tenant',
  reference: 'REF1',
  realmId: landlord,
  leaseId: { timeRange: 'months' },
  rents: [],
  properties: [],
  isCompany: false
});

const makeLandlord = (signature) => ({
  _id: 'realm-a',
  name: 'Our Organization',
  isCompany: false,
  contacts: [],
  addresses: [],
  signature
});

describe('getRentsData organization scoping', () => {
  beforeEach(() => {
    capturedFilter = undefined;
  });

  it('scopes the tenant lookup to the organization', async () => {
    dbTenant = makeDbTenant(makeLandlord(undefined));

    await getRentsData({
      id: 'tenant-1',
      term: '2024030100',
      organizationId: 'realm-a'
    });

    expect(capturedFilter).toEqual({ _id: 'tenant-1', realmId: 'realm-a' });
  });

  // regression: realm.signature was joined to the uploads directory and read
  // with no validation, allowing arbitrary file reads embedded in the PDF
  it('ignores a signature key escaping the uploads directory', async () => {
    dbTenant = makeDbTenant(makeLandlord('../../../../etc/passwd'));

    const { landlord } = await getRentsData({
      id: 'tenant-1',
      term: '2024030100',
      organizationId: 'realm-a'
    });

    expect(landlord.hasSignature).toBe(false);
    expect(landlord.signatureUrl).toBeUndefined();
  });

  it('ignores a signature key owned by another organization', async () => {
    dbTenant = makeDbTenant(makeLandlord('victimorg-realm-b/signature.png'));

    const { landlord } = await getRentsData({
      id: 'tenant-1',
      term: '2024030100',
      organizationId: 'realm-a'
    });

    expect(landlord.hasSignature).toBe(false);
    expect(landlord.signatureUrl).toBeUndefined();
  });

  // company name for companies, organization name otherwise - was the
  // first contact's name for individuals
  it('names an individual landlord by the organization name', async () => {
    dbTenant = makeDbTenant({
      ...makeLandlord(undefined),
      contacts: [{ name: 'Jane Doe' }]
    });

    const { landlord } = await getRentsData({
      id: 'tenant-1',
      term: '2024030100',
      organizationId: 'realm-a'
    });

    expect(landlord.name).toEqual('Our Organization');
  });

  // regression: companies created at first access had no companyInfo, so
  // the name came out empty and every template reading companyInfo crashed
  it('falls back to the organization name for a company without details', async () => {
    dbTenant = makeDbTenant({ ...makeLandlord(undefined), isCompany: true });

    const { landlord } = await getRentsData({
      id: 'tenant-1',
      term: '2024030100',
      organizationId: 'realm-a'
    });

    expect(landlord.name).toEqual('Our Organization');
    expect(landlord.companyInfo).toEqual({});
    expect(landlord.hasCompanyInfo).toBe(false);
  });

  it('names a company landlord by the company name', async () => {
    dbTenant = makeDbTenant({
      ...makeLandlord(undefined),
      isCompany: true,
      companyInfo: { name: 'ACME Corp' }
    });

    const { landlord } = await getRentsData({
      id: 'tenant-1',
      term: '2024030100',
      organizationId: 'realm-a'
    });

    expect(landlord.name).toEqual('ACME Corp');
  });
});

describe('isOwnedRealmKey', () => {
  const realm = { _id: 'realm-a' };

  it('accepts keys inside the organization upload folder', () => {
    expect(isOwnedRealmKey(realm, 'myorg-realm-a/signature.png')).toBe(true);
    expect(isOwnedRealmKey(realm, 'myorg-realm-a/folder/file.pdf')).toBe(true);
    // the folder survives an organization rename: only the id suffix counts
    expect(isOwnedRealmKey(realm, 'renamed-realm-a/file.pdf')).toBe(true);
  });

  it('rejects keys of another organization', () => {
    expect(isOwnedRealmKey(realm, 'victim-realm-b/signature.png')).toBe(false);
  });

  it('rejects traversal, absolute and empty keys', () => {
    expect(isOwnedRealmKey(realm, '../secrets')).toBe(false);
    expect(isOwnedRealmKey(realm, 'myorg-realm-a/../../etc/passwd')).toBe(
      false
    );
    expect(isOwnedRealmKey(realm, '/etc/passwd')).toBe(false);
    expect(isOwnedRealmKey(realm, '')).toBe(false);
    expect(isOwnedRealmKey(realm, undefined)).toBe(false);
  });

  it('rejects backslash smuggling', () => {
    expect(isOwnedRealmKey(realm, 'victim-realm-b\\file.png')).toBe(false);
  });
});

describe('caseInsensitiveExactMatch', () => {
  it('matches the same email regardless of case', () => {
    expect(caseInsensitiveExactMatch('j.doe@x.com').test('J.Doe@X.com')).toBe(
      true
    );
  });

  it('does not treat regex metacharacters as wildcards', () => {
    expect(caseInsensitiveExactMatch('j.doe@x.com').test('jxdoe@x.com')).toBe(
      false
    );
  });

  it('does not match substrings or superstrings', () => {
    expect(caseInsensitiveExactMatch('b@x.com').test('ab@x.com')).toBe(false);
    expect(caseInsensitiveExactMatch('ab@x.com').test('b@x.com')).toBe(false);
  });
});

describe('resolveTemplateMarker', () => {
  const values = {
    tenant: { name: 'John Tenant' },
    properties: { list: [{ name: 'Flat 1' }] }
  };

  it('resolves plain property paths', () => {
    expect(resolveTemplateMarker('{{tenant.name}}', values)).toEqual(
      'John Tenant'
    );
    expect(
      resolveTemplateMarker('{{properties.list.[0].name}}', values)
    ).toEqual('Flat 1');
  });

  it('resolves missing paths to an empty string', () => {
    expect(resolveTemplateMarker('{{missing.path}}', values)).toEqual('');
    expect(resolveTemplateMarker(undefined, values)).toEqual('');
  });

  // regression: markers used to be compiled with Handlebars, executing
  // whatever template a landlord stored in a template node
  it('never executes template syntax', () => {
    expect(resolveTemplateMarker('{{#each tenant}}x{{/each}}', values)).toEqual(
      ''
    );
    expect(
      resolveTemplateMarker('{{tenant.name}}{{tenant.name}}', values)
    ).toEqual('');
    expect(resolveTemplateMarker('not a marker', values)).toEqual('');
  });

  it('blocks prototype-chain segments', () => {
    expect(resolveTemplateMarker('{{constructor}}', values)).toEqual('');
    expect(resolveTemplateMarker('{{__proto__.polluted}}', values)).toEqual('');
    expect(
      resolveTemplateMarker('{{tenant.constructor.name}}', values)
    ).toEqual('');
  });
});
