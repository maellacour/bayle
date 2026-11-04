/* eslint-env node, mocha */
import { jest } from '@jest/globals';

const REALM_ID = 'realm-1';

let constructedColocation;
let constructedRegularizations;
let dbColocation;
let dbColocations;
let dbTenants;
let dbProperty;
let splitResult;
let colocationFindCalls;
let colocationFindOneCalls;
let colocationFindOneAndUpdateCalls;
let colocationDeleteManyCalls;
let tenantFindCalls;
let propertyFindOneCalls;

class ColocationModel {
  constructor(doc) {
    constructedColocation = doc;
    Object.assign(this, doc);
    if (!this._id) {
      this._id = 'coloc-new';
    }
  }

  async save() {
    return this;
  }

  toObject() {
    return { ...this };
  }
}
ColocationModel.find = (filter) => {
  colocationFindCalls.push(filter);
  return { sort: () => ({ lean: async () => dbColocations }) };
};
ColocationModel.findOne = (filter) => {
  colocationFindOneCalls.push(filter);
  return { lean: async () => dbColocation };
};
ColocationModel.findOneAndUpdate = (filter, update, options) => {
  colocationFindOneAndUpdateCalls.push({ filter, update, options });
  return { lean: async () => dbColocation };
};
ColocationModel.deleteMany = async (filter) => {
  colocationDeleteManyCalls.push(filter);
  return {};
};

class ChargeRegularizationModel {
  constructor(doc) {
    constructedRegularizations.push(doc);
    Object.assign(this, doc);
    this._id = `reg-${constructedRegularizations.length}`;
  }

  async save() {
    return this;
  }

  toObject() {
    return { ...this };
  }
}

// equalShares/sharesAreComplete faithfully mirror the pure implementation in
// @bayle/common/utils/charges; splitCommonCharges is driven per test.
const Charges = {
  equalShares: jest.fn((n) => {
    const per = Math.floor(10000 / n);
    let remainder = 10000 - per * n;
    return Array.from({ length: n }, () => {
      const bump = remainder > 0 ? 1 : 0;
      remainder -= bump;
      return (per + bump) / 100;
    });
  }),
  sharesAreComplete: jest.fn(
    (percents = []) =>
      Math.abs(percents.reduce((sum, p) => sum + (p || 0), 0) - 100) < 0.01
  ),
  splitCommonCharges: jest.fn(() => splitResult)
};

jest.unstable_mockModule('@bayle/common', () => ({
  Charges,
  Collections: {
    ChargeRegularization: ChargeRegularizationModel,
    Colocation: ColocationModel,
    Property: {
      findOne: (filter) => {
        propertyFindOneCalls.push(filter);
        return { lean: async () => dbProperty };
      }
    },
    Tenant: {
      find: (filter) => {
        tenantFindCalls.push(filter);
        return { lean: async () => dbTenants };
      }
    }
  },
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
  },
  ServiceError: class ServiceError extends Error {
    constructor(message, status) {
      super(message);
      this.status = status;
    }
  }
}));

const ColocationManager = await import('../../managers/colocationmanager.js');

const makeRes = () => ({ json: jest.fn(), sendStatus: jest.fn() });
const makeReq = ({ body = {}, params = {}, query = {} } = {}) => ({
  realm: { _id: REALM_ID },
  body,
  params,
  query
});

describe('colocationmanager', () => {
  beforeEach(() => {
    constructedColocation = undefined;
    constructedRegularizations = [];
    dbColocation = null;
    dbColocations = [];
    dbTenants = [
      { _id: 't1', name: 'Alice', properties: [{ rent: 500 }, { rent: 100 }] },
      { _id: 't2', name: 'Bob', properties: [{ rent: 400.5 }] }
    ];
    dbProperty = { _id: 'prop-1', name: 'Big flat', price: 1000 };
    splitResult = {};
    colocationFindCalls = [];
    colocationFindOneCalls = [];
    colocationFindOneAndUpdateCalls = [];
    colocationDeleteManyCalls = [];
    tenantFindCalls = [];
    propertyFindOneCalls = [];
    jest.clearAllMocks();
  });

  describe('add', () => {
    it('defaults missing quote-parts to equal shares and enriches', async () => {
      const res = makeRes();

      await ColocationManager.add(
        makeReq({
          body: {
            name: 'Flat share',
            propertyId: 'prop-1',
            members: [{ tenantId: 't1' }, { tenantId: 't2' }],
            realmId: 'evil-realm'
          }
        }),
        res
      );

      expect(constructedColocation.realmId).toEqual(REALM_ID);
      expect(constructedColocation.members).toEqual([
        { tenantId: 't1', sharePercent: 50 },
        { tenantId: 't2', sharePercent: 50 }
      ]);
      // enrichment stays inside the caller realm
      expect(tenantFindCalls[0]).toEqual({
        _id: { $in: ['t1', 't2'] },
        realmId: REALM_ID
      });
      expect(propertyFindOneCalls[0]).toEqual({
        _id: 'prop-1',
        realmId: REALM_ID
      });

      const [colocation] = res.json.mock.calls[0];
      expect(colocation.members).toEqual([
        {
          tenantId: 't1',
          sharePercent: 50,
          tenant: { _id: 't1', name: 'Alice', rentAmount: 600 }
        },
        {
          tenantId: 't2',
          sharePercent: 50,
          tenant: { _id: 't2', name: 'Bob', rentAmount: 400.5 }
        }
      ]);
      expect(colocation.property).toEqual({ _id: 'prop-1', name: 'Big flat' });
      expect(colocation.sharesComplete).toEqual(true);
      expect(colocation.totalRentAmount).toEqual(1000.5);
    });

    it('keeps the provided shares and only fills the missing ones', async () => {
      await ColocationManager.add(
        makeReq({
          body: {
            name: 'Flat share',
            members: [
              { tenantId: 't1', sharePercent: 70 },
              { tenantId: 't2' },
              { tenantId: 't3' }
            ]
          }
        }),
        makeRes()
      );

      expect(constructedColocation.members).toEqual([
        { tenantId: 't1', sharePercent: 70 },
        { tenantId: 't2', sharePercent: 33.33 },
        { tenantId: 't3', sharePercent: 33.33 }
      ]);
    });

    it('accepts a colocation created before its members are known', async () => {
      dbTenants = [];

      await ColocationManager.add(
        makeReq({ body: { name: 'Empty' } }),
        makeRes()
      );

      expect(constructedColocation.members).toEqual([]);
    });

    it('handles unknown tenants and a colocation without a dwelling', async () => {
      dbTenants = [];
      const res = makeRes();

      await ColocationManager.add(
        makeReq({
          body: { name: 'Empty', members: [{ tenantId: 'ghost' }] }
        }),
        res
      );

      expect(propertyFindOneCalls).toHaveLength(0);
      const [colocation] = res.json.mock.calls[0];
      expect(colocation.members[0].tenant).toBeNull();
      expect(colocation.property).toBeNull();
      expect(colocation.totalRentAmount).toEqual(0);
    });
  });

  describe('update', () => {
    it('updates inside the caller realm with the editable fields only', async () => {
      dbColocation = {
        _id: 'coloc-1',
        members: [
          { tenantId: 't1', sharePercent: 60 },
          { tenantId: 't2', sharePercent: 40 }
        ]
      };
      const res = makeRes();

      await ColocationManager.update(
        makeReq({
          body: {
            _id: 'coloc-1',
            name: 'Renamed',
            members: [
              { tenantId: 't1', sharePercent: 60 },
              { tenantId: 't2', sharePercent: 40 }
            ],
            realmId: 'evil-realm'
          }
        }),
        res
      );

      const { filter, update, options } = colocationFindOneAndUpdateCalls[0];
      expect(filter).toEqual({ realmId: REALM_ID, _id: 'coloc-1' });
      expect(update.realmId).toBeUndefined();
      expect(update.name).toEqual('Renamed');
      expect(update.members).toEqual([
        { tenantId: 't1', sharePercent: 60 },
        { tenantId: 't2', sharePercent: 40 }
      ]);
      expect(update.updatedDate).toBeInstanceOf(Date);
      expect(options).toEqual({ new: true });

      const [colocation] = res.json.mock.calls[0];
      expect(colocation.sharesComplete).toEqual(true);
      expect(colocation.totalRentAmount).toEqual(1000.5);
    });

    it('leaves the members untouched when the body omits them', async () => {
      dbColocation = { _id: 'coloc-1', members: [] };

      await ColocationManager.update(
        makeReq({ body: { _id: 'coloc-1', name: 'Renamed' } }),
        makeRes()
      );

      expect(colocationFindOneAndUpdateCalls[0].update.members).toBeUndefined();
    });

    it('fails with 404 when the colocation belongs to another realm', async () => {
      dbColocation = null;
      const res = makeRes();

      await ColocationManager.update(
        makeReq({ body: { _id: 'coloc-1', name: 'Renamed' } }),
        res
      );

      expect(res.sendStatus).toHaveBeenCalledWith(404);
      expect(res.json).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('only deletes the requested ids inside the caller realm', async () => {
      const res = makeRes();

      await ColocationManager.remove(
        makeReq({ params: { ids: 'coloc-1,coloc-2' } }),
        res
      );

      expect(colocationDeleteManyCalls[0]).toEqual({
        _id: { $in: ['coloc-1', 'coloc-2'] },
        realmId: REALM_ID
      });
      expect(res.sendStatus).toHaveBeenCalledWith(200);
    });
  });

  describe('all', () => {
    it('lists the realm colocations, filtered by property', async () => {
      dbColocations = [
        { _id: 'coloc-1', propertyId: 'prop-1', members: [] },
        { _id: 'coloc-2', propertyId: 'prop-1', members: [] }
      ];
      const res = makeRes();

      await ColocationManager.all(
        makeReq({ query: { propertyId: 'prop-1' } }),
        res
      );

      expect(colocationFindCalls[0]).toEqual({
        realmId: REALM_ID,
        propertyId: 'prop-1'
      });
      const [colocations] = res.json.mock.calls[0];
      expect(colocations).toHaveLength(2);
      expect(colocations[0].property).toEqual({
        _id: 'prop-1',
        name: 'Big flat'
      });
    });

    it('lists every realm colocation when no filter is given', async () => {
      const res = makeRes();

      await ColocationManager.all(makeReq(), res);

      expect(colocationFindCalls[0]).toEqual({ realmId: REALM_ID });
      expect(res.json).toHaveBeenCalledWith([]);
    });
  });

  describe('one', () => {
    it('fetches the colocation scoped to the caller realm', async () => {
      dbColocation = { _id: 'coloc-1', members: [] };
      const res = makeRes();

      await ColocationManager.one(makeReq({ params: { id: 'coloc-1' } }), res);

      expect(colocationFindOneCalls[0]).toEqual({
        _id: 'coloc-1',
        realmId: REALM_ID
      });
      const [colocation] = res.json.mock.calls[0];
      expect(colocation._id).toEqual('coloc-1');
    });

    it('fails with 404 when the colocation belongs to another realm', async () => {
      dbColocation = null;
      const res = makeRes();

      await ColocationManager.one(makeReq({ params: { id: 'coloc-1' } }), res);

      expect(res.sendStatus).toHaveBeenCalledWith(404);
    });
  });

  describe('regularize', () => {
    const PERIOD = {
      periodStart: new Date(2025, 0, 1),
      periodEnd: new Date(2025, 11, 31)
    };

    it('rejects a regularization without a period', async () => {
      await expect(
        ColocationManager.regularize(
          makeReq({ params: { id: 'coloc-1' }, body: { lines: [] } }),
          makeRes()
        )
      ).rejects.toMatchObject({ status: 400 });
    });

    it('fails with 404 when the colocation belongs to another realm', async () => {
      dbColocation = null;
      const res = makeRes();

      await ColocationManager.regularize(
        makeReq({ params: { id: 'coloc-1' }, body: { ...PERIOD } }),
        res
      );

      expect(colocationFindOneCalls[0]).toEqual({
        _id: 'coloc-1',
        realmId: REALM_ID
      });
      expect(res.sendStatus).toHaveBeenCalledWith(404);
    });

    it('creates one regularization per member with its quote-part', async () => {
      const members = [
        { tenantId: 't1', sharePercent: 60 },
        { tenantId: 't2', sharePercent: 40 }
      ];
      const lines = [{ label: 'Water', amount: 100, recoverable: true }];
      dbColocation = { _id: 'coloc-1', members };
      splitResult = {
        t1: [{ label: 'Water', amount: 60, recoverable: true }],
        t2: [{ label: 'Water', amount: 40, recoverable: true }]
      };
      const res = makeRes();

      await ColocationManager.regularize(
        makeReq({ params: { id: 'coloc-1' }, body: { ...PERIOD, lines } }),
        res
      );

      expect(Charges.splitCommonCharges).toHaveBeenCalledWith(lines, members);
      expect(constructedRegularizations).toEqual([
        {
          realmId: REALM_ID,
          tenantId: 't1',
          ...PERIOD,
          lines: [{ label: 'Water', amount: 60, recoverable: true }],
          note: ''
        },
        {
          realmId: REALM_ID,
          tenantId: 't2',
          ...PERIOD,
          lines: [{ label: 'Water', amount: 40, recoverable: true }],
          note: ''
        }
      ]);
      const [created] = res.json.mock.calls[0];
      expect(created).toHaveLength(2);
      expect(created.map(({ tenantId }) => tenantId)).toEqual(['t1', 't2']);
    });

    it('creates an empty regularization for a member missing a share', async () => {
      dbColocation = { _id: 'coloc-1', members: [{ tenantId: 't3' }] };
      splitResult = {};
      const res = makeRes();

      await ColocationManager.regularize(
        makeReq({ params: { id: 'coloc-1' }, body: { ...PERIOD } }),
        res
      );

      expect(constructedRegularizations[0].lines).toEqual([]);
    });
  });
});
