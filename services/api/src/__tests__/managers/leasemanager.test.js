/* eslint-env node, mocha */
import { jest } from '@jest/globals';

const REALM_ID = 'realm-1';

let constructedLease;
let dbTenants;
let dbLease;
let dbLeases;
let dbUpdatedLease;
let dbTemplates;
let tenantFindCalls;
let leaseFindCalls;
let leaseFindOneCalls;
let leaseFindOneAndUpdateCalls;
let templateFindCalls;
let session;

const leaseDeleteMany = jest.fn();
const templateDeleteMany = jest.fn();
const templateUpdateMany = jest.fn();
const loggerError = jest.fn();

// mongoose-like query: awaitable directly or through .sort().lean()/.lean()
const makeQuery = (get) => ({
  sort: () => ({ lean: async () => get() }),
  lean: async () => get(),
  then: (resolve, reject) => Promise.resolve().then(get).then(resolve, reject)
});

class LeaseModel {
  constructor(doc) {
    constructedLease = doc;
    Object.assign(this, doc);
    if (!this._id) {
      this._id = 'lease-new';
    }
  }

  async save() {
    return this;
  }
}
LeaseModel.find = (filter) => {
  leaseFindCalls.push(filter);
  return makeQuery(() => dbLeases);
};
LeaseModel.findOne = (filter) => {
  leaseFindOneCalls.push(filter);
  return { lean: async () => dbLease };
};
LeaseModel.findOneAndUpdate = (filter, update, options) => {
  leaseFindOneAndUpdateCalls.push({ filter, update, options });
  return { lean: async () => dbUpdatedLease };
};
LeaseModel.deleteMany = leaseDeleteMany;

jest.unstable_mockModule('@bayle/common', () => ({
  Collections: {
    Lease: LeaseModel,
    Tenant: {
      find: (filter, projection) => {
        tenantFindCalls.push({ filter, projection });
        return { lean: async () => dbTenants };
      }
    },
    Template: {
      find: (filter) => {
        templateFindCalls.push(filter);
        return makeQuery(() => dbTemplates);
      },
      deleteMany: templateDeleteMany,
      updateMany: templateUpdateMany
    },
    startSession: async () => session
  },
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: loggerError
  },
  ServiceError: class ServiceError extends Error {
    constructor(message, status) {
      super(message);
      this.status = status;
    }
  }
}));

const LeaseManager = await import('../../managers/leasemanager.js');

const makeRes = () => ({ json: jest.fn(), sendStatus: jest.fn() });
const makeReq = ({ body = {}, params = {} } = {}) => ({
  realm: { _id: REALM_ID },
  body,
  params
});

describe('leasemanager', () => {
  beforeEach(() => {
    constructedLease = undefined;
    dbTenants = [];
    dbLease = null;
    dbLeases = [];
    dbUpdatedLease = null;
    dbTemplates = [];
    tenantFindCalls = [];
    leaseFindCalls = [];
    leaseFindOneCalls = [];
    leaseFindOneAndUpdateCalls = [];
    templateFindCalls = [];
    session = {
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(async () => {}),
      abortTransaction: jest.fn(async () => {}),
      endSession: jest.fn()
    };
    jest.clearAllMocks();
    leaseDeleteMany.mockResolvedValue({});
    templateDeleteMany.mockResolvedValue({});
    templateUpdateMany.mockResolvedValue({});
  });

  describe('add', () => {
    it('rejects a lease without a name', async () => {
      await expect(
        LeaseManager.add(makeReq({ body: { numberOfTerms: 9 } }), makeRes())
      ).rejects.toMatchObject({ status: 422 });

      expect(loggerError).toHaveBeenCalled();
      expect(constructedLease).toBeUndefined();
    });

    it('stores the lease under the caller realm, not the body one', async () => {
      const res = makeRes();

      await LeaseManager.add(
        makeReq({
          body: {
            name: '369',
            numberOfTerms: 9,
            timeRange: 'years',
            active: true,
            realmId: 'evil-realm'
          }
        }),
        res
      );

      expect(constructedLease.realmId).toEqual(REALM_ID);
      expect(constructedLease.active).toEqual(true);
      expect(tenantFindCalls[0].filter).toEqual({ realmId: REALM_ID });
      const [lease] = res.json.mock.calls[0];
      expect(lease.usedByTenants).toEqual(false);
    });

    it('deactivates a lease missing its terms even when sent active', async () => {
      await LeaseManager.add(
        makeReq({ body: { name: 'Incomplete', active: true } }),
        makeRes()
      );

      expect(constructedLease.active).toEqual(false);
    });
  });

  describe('update', () => {
    it('rejects a lease without a name', async () => {
      await expect(
        LeaseManager.update(makeReq({ body: { _id: 'lease-1' } }), makeRes())
      ).rejects.toMatchObject({ status: 422 });
    });

    it('fails with 404 when the lease belongs to another realm', async () => {
      dbUpdatedLease = null;

      await expect(
        LeaseManager.update(
          makeReq({ body: { _id: 'lease-1', name: '369' } }),
          makeRes()
        )
      ).rejects.toMatchObject({ status: 404 });

      expect(leaseFindOneAndUpdateCalls[0].filter).toEqual({
        realmId: REALM_ID,
        _id: 'lease-1'
      });
    });

    it('updates every field of an unused lease and derives active', async () => {
      dbUpdatedLease = { _id: 'lease-1', name: '369' };
      const res = makeRes();

      await LeaseManager.update(
        makeReq({
          body: {
            _id: 'lease-1',
            name: '369',
            numberOfTerms: 9,
            timeRange: 'years'
          }
        }),
        res
      );

      const { update, options } = leaseFindOneAndUpdateCalls[0];
      expect(update.numberOfTerms).toEqual(9);
      expect(update.active).toEqual(true);
      expect(options).toEqual({ new: true });
      const [lease] = res.json.mock.calls[0];
      expect(lease.usedByTenants).toEqual(false);
    });

    // regression: for an unused lease the raw body was the update document,
    // so its realmId moved the lease to another organization
    it('keeps an unused lease in the caller realm', async () => {
      dbUpdatedLease = { _id: 'lease-1', name: '369' };

      await LeaseManager.update(
        makeReq({
          body: { _id: 'lease-1', name: '369', realmId: 'evil-realm' }
        }),
        makeRes()
      );

      const { filter, update } = leaseFindOneAndUpdateCalls[0];
      expect(filter.realmId).toEqual(REALM_ID);
      expect(update.realmId).toEqual(REALM_ID);
    });

    it('only updates the harmless fields of a lease in use', async () => {
      dbTenants = [{ leaseId: 'lease-1' }];
      dbUpdatedLease = { _id: 'lease-1', name: 'Renamed' };
      const res = makeRes();

      await LeaseManager.update(
        makeReq({
          body: {
            _id: 'lease-1',
            name: 'Renamed',
            description: 'better name',
            active: true,
            renewable: true,
            stepperMode: false,
            // changing the schedule of signed contracts must be ignored
            numberOfTerms: 24,
            timeRange: 'months'
          }
        }),
        res
      );

      expect(leaseFindOneAndUpdateCalls[0].update).toEqual({
        name: 'Renamed',
        description: 'better name',
        active: true,
        renewable: true,
        stepperMode: false
      });
      const [lease] = res.json.mock.calls[0];
      expect(lease.usedByTenants).toEqual(true);
    });
  });

  describe('remove', () => {
    it('refuses to remove a lease referenced by a tenant', async () => {
      dbTenants = [{ leaseId: 'lease-1' }];

      await expect(
        LeaseManager.remove(
          makeReq({ params: { ids: 'lease-1,lease-2' } }),
          makeRes()
        )
      ).rejects.toMatchObject({ status: 422 });

      expect(leaseDeleteMany).not.toHaveBeenCalled();
    });

    it('fails with 404 when no lease matches in the realm', async () => {
      dbLeases = [];

      await expect(
        LeaseManager.remove(makeReq({ params: { ids: 'lease-1' } }), makeRes())
      ).rejects.toMatchObject({ status: 404 });

      expect(leaseFindCalls[0]).toEqual({
        realmId: REALM_ID,
        _id: { $in: ['lease-1'] }
      });
    });

    it('removes the leases and prunes their templates in the realm', async () => {
      dbLeases = [{ _id: 'lease-1' }, { _id: 'lease-2' }];
      dbTemplates = [
        { _id: 'tpl-only', linkedResourceIds: ['lease-1'] },
        { _id: 'tpl-shared', linkedResourceIds: ['lease-1', 'lease-9'] }
      ];
      const res = makeRes();

      await LeaseManager.remove(
        makeReq({ params: { ids: 'lease-1,lease-2' } }),
        res
      );

      expect(templateFindCalls[0]).toEqual({
        realmId: REALM_ID,
        linkedResourceIds: { $in: ['lease-1', 'lease-2'] }
      });
      expect(leaseDeleteMany).toHaveBeenCalledWith({
        _id: { $in: ['lease-1', 'lease-2'] },
        realmId: REALM_ID
      });
      // only the template linked to nothing else is deleted...
      expect(templateDeleteMany).toHaveBeenCalledWith({
        _id: { $in: ['tpl-only'] },
        realmId: REALM_ID
      });
      // ...the shared one just loses the reference
      expect(templateUpdateMany).toHaveBeenCalledWith(
        {
          realmId: REALM_ID,
          linkedResourceIds: { $in: ['lease-1', 'lease-2'] }
        },
        { $pull: { linkedResourceIds: { $in: ['lease-1', 'lease-2'] } } }
      );
      expect(session.commitTransaction).toHaveBeenCalled();
      expect(session.endSession).toHaveBeenCalled();
      expect(res.sendStatus).toHaveBeenCalledWith(200);
    });

    it('rolls back the transaction when a deletion fails', async () => {
      dbLeases = [{ _id: 'lease-1' }];
      templateUpdateMany.mockRejectedValue(new Error('mongo down'));

      await expect(
        LeaseManager.remove(makeReq({ params: { ids: 'lease-1' } }), makeRes())
      ).rejects.toMatchObject({ status: 500 });

      expect(session.abortTransaction).toHaveBeenCalled();
      expect(session.commitTransaction).not.toHaveBeenCalled();
      expect(session.endSession).toHaveBeenCalled();
    });
  });

  describe('all', () => {
    it('lists the realm leases flagged with their tenant usage', async () => {
      dbLeases = [{ _id: 'lease-1' }, { _id: 'lease-2' }];
      dbTenants = [{ leaseId: 'lease-2' }];
      const res = makeRes();

      await LeaseManager.all(makeReq(), res);

      expect(leaseFindCalls[0]).toEqual({ realmId: REALM_ID });
      const [leases] = res.json.mock.calls[0];
      expect(leases).toEqual([
        { _id: 'lease-1', usedByTenants: false },
        { _id: 'lease-2', usedByTenants: true }
      ]);
    });
  });

  describe('one', () => {
    it('fetches the lease scoped to the caller realm', async () => {
      dbLease = { _id: 'lease-1', name: '369' };
      dbTenants = [{ leaseId: 'lease-1' }];
      const res = makeRes();

      await LeaseManager.one(makeReq({ params: { id: 'lease-1' } }), res);

      expect(leaseFindOneCalls[0]).toEqual({
        _id: 'lease-1',
        realmId: REALM_ID
      });
      const [lease] = res.json.mock.calls[0];
      expect(lease.usedByTenants).toEqual(true);
    });

    it('fails with 404 when the lease belongs to another realm', async () => {
      dbLease = null;

      await expect(
        LeaseManager.one(makeReq({ params: { id: 'lease-1' } }), makeRes())
      ).rejects.toMatchObject({ status: 404 });
    });
  });
});
