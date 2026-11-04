/* eslint-env node, mocha */
import { jest } from '@jest/globals';

const REALM_ID = 'realm-1';
const TENANT_ID = 'tenant-1';
const TERM = 2025010100;

let constructedRegularization;
let dbRegularization;
let dbRegularizations;
let dbUpdatedRegularization;
let dbTenant;
let computed;
let adjustment;
let recomputedRents;
let regularizationFindCalls;
let regularizationFindOneCalls;
let regularizationFindOneAndUpdateCalls;
let regularizationDeleteManyCalls;
let tenantFindOneCalls;
let tenantUpdateOneCalls;

class ChargeRegularizationModel {
  constructor(doc) {
    constructedRegularization = doc;
    Object.assign(this, doc);
    if (!this._id) {
      this._id = 'reg-new';
    }
  }

  async save() {
    return this;
  }

  toObject() {
    return { ...this };
  }
}
ChargeRegularizationModel.find = (filter) => {
  regularizationFindCalls.push(filter);
  return { sort: () => ({ lean: async () => dbRegularizations }) };
};
ChargeRegularizationModel.findOne = (filter) => {
  regularizationFindOneCalls.push(filter);
  return { lean: async () => dbRegularization };
};
ChargeRegularizationModel.findOneAndUpdate = (filter, update, options) => {
  regularizationFindOneAndUpdateCalls.push({ filter, update, options });
  return { lean: async () => dbUpdatedRegularization };
};
ChargeRegularizationModel.deleteMany = async (filter) => {
  regularizationDeleteManyCalls.push(filter);
  return {};
};

const Charges = {
  computeRegularization: jest.fn(() => computed),
  regularizationAdjustment: jest.fn(() => adjustment)
};

jest.unstable_mockModule('@bayle/common', () => ({
  Charges,
  Collections: {
    ChargeRegularization: ChargeRegularizationModel,
    Tenant: {
      findOne: (filter) => {
        tenantFindOneCalls.push(filter);
        return { lean: async () => dbTenant };
      },
      updateOne: async (filter, update) => {
        tenantUpdateOneCalls.push({ filter, update });
        return { modifiedCount: 1 };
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

const i18nTranslate = jest.fn(({ phrase }) => phrase);
jest.unstable_mockModule('i18n', () => ({
  default: { __: i18nTranslate }
}));

const payTerm = jest.fn(() => ({ rents: recomputedRents }));
jest.unstable_mockModule('../../managers/contract.js', () => ({ payTerm }));

const ChargeRegularizationManager = await import(
  '../../managers/chargeregularizationmanager.js'
);

const PERIOD_START = new Date(2025, 0, 1);
const PERIOD_END = new Date(2025, 5, 30);
// what regularizationDescription builds from the mocked i18n + the period
const DESCRIPTION = 'Charge regularization 01/01/2025 - 30/06/2025';
const LINES = [{ label: 'Water', amount: 80, recoverable: true }];

const makeRes = () => ({ json: jest.fn(), sendStatus: jest.fn() });
const makeReq = ({ body = {}, params = {}, query = {} } = {}) => ({
  realm: { _id: REALM_ID, locale: 'fr-FR' },
  body,
  params,
  query
});

const storedRegularization = (overrides) => ({
  _id: 'reg-1',
  realmId: REALM_ID,
  tenantId: TENANT_ID,
  periodStart: PERIOD_START,
  periodEnd: PERIOD_END,
  lines: LINES,
  ...overrides
});

const storedTenant = (rentOverrides) => ({
  _id: TENANT_ID,
  realmId: REALM_ID,
  frequency: 'months',
  beginDate: new Date(2024, 0, 1),
  endDate: new Date(2033, 11, 31),
  terminationDate: undefined,
  discount: 5,
  vatRatio: 0.2,
  properties: [{ propertyId: 'prop-1', rent: 500 }],
  rents: [
    {
      term: TERM,
      payments: [{ amount: 100, type: 'cash' }],
      debts: [{ description: 'repairs', amount: 10 }],
      discounts: [
        { origin: 'contract', description: 'contract promo', amount: 3 },
        { origin: 'settlement', description: 'gesture', amount: 2 }
      ],
      description: 'January rent',
      ...rentOverrides
    }
  ]
});

describe('chargeregularizationmanager', () => {
  beforeEach(() => {
    constructedRegularization = undefined;
    dbRegularization = null;
    dbRegularizations = [];
    dbUpdatedRegularization = null;
    dbTenant = storedTenant();
    computed = { provisionsCalled: 120, recoverableTotal: 80, balance: 40 };
    adjustment = { type: 'discount', amount: 40 };
    recomputedRents = [{ term: TERM, recomputed: true }];
    regularizationFindCalls = [];
    regularizationFindOneCalls = [];
    regularizationFindOneAndUpdateCalls = [];
    regularizationDeleteManyCalls = [];
    tenantFindOneCalls = [];
    tenantUpdateOneCalls = [];
    jest.clearAllMocks();
  });

  describe('add', () => {
    it('only persists the editable fields under the caller realm', async () => {
      const res = makeRes();

      await ChargeRegularizationManager.add(
        makeReq({
          body: {
            tenantId: TENANT_ID,
            periodStart: PERIOD_START,
            periodEnd: PERIOD_END,
            lines: LINES,
            note: 'water bill',
            shared: true,
            realmId: 'evil-realm',
            createdDate: 'spoofed',
            appliedToTerm: TERM
          }
        }),
        res
      );

      expect(constructedRegularization).toEqual({
        tenantId: TENANT_ID,
        periodStart: PERIOD_START,
        periodEnd: PERIOD_END,
        lines: LINES,
        note: 'water bill',
        shared: true,
        realmId: REALM_ID
      });
      expect(tenantFindOneCalls[0]).toEqual({
        _id: TENANT_ID,
        realmId: REALM_ID
      });
      expect(Charges.computeRegularization).toHaveBeenCalledWith(
        dbTenant.rents,
        LINES,
        PERIOD_START,
        PERIOD_END
      );
      const [regularization] = res.json.mock.calls[0];
      expect(regularization.computed).toEqual(computed);
    });
  });

  describe('update', () => {
    it('updates the editable fields inside the caller realm', async () => {
      dbUpdatedRegularization = storedRegularization({ note: 'revised' });
      const res = makeRes();

      await ChargeRegularizationManager.update(
        makeReq({
          body: { _id: 'reg-1', note: 'revised', realmId: 'evil-realm' }
        }),
        res
      );

      const { filter, update, options } =
        regularizationFindOneAndUpdateCalls[0];
      expect(filter).toEqual({ realmId: REALM_ID, _id: 'reg-1' });
      expect(update.note).toEqual('revised');
      expect(update.realmId).toBeUndefined();
      expect(update.updatedDate).toBeInstanceOf(Date);
      expect(options).toEqual({ new: true });
      const [regularization] = res.json.mock.calls[0];
      expect(regularization.computed).toEqual(computed);
    });

    it('fails with 404 when it belongs to another realm', async () => {
      dbUpdatedRegularization = null;
      const res = makeRes();

      await ChargeRegularizationManager.update(
        makeReq({ body: { _id: 'reg-1', note: 'revised' } }),
        res
      );

      expect(res.sendStatus).toHaveBeenCalledWith(404);
      expect(res.json).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('only deletes the requested ids inside the caller realm', async () => {
      const res = makeRes();

      await ChargeRegularizationManager.remove(
        makeReq({ params: { ids: 'reg-1,reg-2' } }),
        res
      );

      expect(regularizationDeleteManyCalls[0]).toEqual({
        _id: { $in: ['reg-1', 'reg-2'] },
        realmId: REALM_ID
      });
      expect(res.sendStatus).toHaveBeenCalledWith(200);
    });
  });

  describe('all', () => {
    it('lists the realm regularizations and loads each tenant once', async () => {
      dbRegularizations = [
        storedRegularization({ _id: 'reg-1' }),
        storedRegularization({ _id: 'reg-2' })
      ];
      const res = makeRes();

      await ChargeRegularizationManager.all(makeReq(), res);

      expect(regularizationFindCalls[0]).toEqual({ realmId: REALM_ID });
      // both regularizations target the same tenant: one single lookup
      expect(tenantFindOneCalls).toHaveLength(1);
      const [regularizations] = res.json.mock.calls[0];
      expect(regularizations).toHaveLength(2);
      expect(regularizations[0].computed).toEqual(computed);
      expect(regularizations[1].computed).toEqual(computed);
    });

    it('narrows the list to one tenant when asked to', async () => {
      const res = makeRes();

      await ChargeRegularizationManager.all(
        makeReq({ query: { tenantId: TENANT_ID } }),
        res
      );

      expect(regularizationFindCalls[0]).toEqual({
        realmId: REALM_ID,
        tenantId: TENANT_ID
      });
      expect(res.json).toHaveBeenCalledWith([]);
    });
  });

  describe('one', () => {
    it('fetches the regularization scoped to the caller realm', async () => {
      dbRegularization = storedRegularization();
      const res = makeRes();

      await ChargeRegularizationManager.one(
        makeReq({ params: { id: 'reg-1' } }),
        res
      );

      expect(regularizationFindOneCalls[0]).toEqual({
        _id: 'reg-1',
        realmId: REALM_ID
      });
      const [regularization] = res.json.mock.calls[0];
      expect(regularization.computed).toEqual(computed);
    });

    it('fails with 404 when it belongs to another realm', async () => {
      dbRegularization = null;
      const res = makeRes();

      await ChargeRegularizationManager.one(
        makeReq({ params: { id: 'reg-1' } }),
        res
      );

      expect(res.sendStatus).toHaveBeenCalledWith(404);
    });
  });

  describe('apply', () => {
    const applyReq = () =>
      makeReq({ params: { id: 'reg-1' }, body: { term: String(TERM) } });

    it('fails with 404 when it belongs to another realm', async () => {
      dbRegularization = null;
      const res = makeRes();

      await ChargeRegularizationManager.apply(applyReq(), res);

      expect(res.sendStatus).toHaveBeenCalledWith(404);
    });

    it('refuses to apply a regularization twice', async () => {
      dbRegularization = storedRegularization({ appliedToTerm: TERM });

      await expect(
        ChargeRegularizationManager.apply(applyReq(), makeRes())
      ).rejects.toMatchObject({ status: 409 });
    });

    it('fails with 404 when the tenant is gone', async () => {
      dbRegularization = storedRegularization();
      dbTenant = null;
      const res = makeRes();

      await ChargeRegularizationManager.apply(applyReq(), res);

      expect(res.sendStatus).toHaveBeenCalledWith(404);
    });

    it('refuses a term outside the rent schedule', async () => {
      dbRegularization = storedRegularization();

      await expect(
        ChargeRegularizationManager.apply(
          makeReq({ params: { id: 'reg-1' }, body: { term: '2099010100' } }),
          makeRes()
        )
      ).rejects.toMatchObject({ status: 400 });
    });

    it('refuses to post a zero balance', async () => {
      dbRegularization = storedRegularization();
      adjustment = null;

      await expect(
        ChargeRegularizationManager.apply(applyReq(), makeRes())
      ).rejects.toMatchObject({ status: 400 });

      expect(Charges.regularizationAdjustment).toHaveBeenCalledWith(
        computed.balance,
        dbTenant.vatRatio
      );
      expect(tenantUpdateOneCalls).toHaveLength(0);
    });

    it('posts a complement due as a debt and recomputes the schedule', async () => {
      dbRegularization = storedRegularization();
      dbUpdatedRegularization = storedRegularization({ appliedToTerm: TERM });
      computed = { provisionsCalled: 80, recoverableTotal: 200, balance: -120 };
      adjustment = { type: 'debt', amount: 100 };
      const res = makeRes();

      await ChargeRegularizationManager.apply(applyReq(), res);

      expect(i18nTranslate).toHaveBeenCalledWith({
        phrase: 'Charge regularization',
        locale: 'fr-FR'
      });

      const [contract, term, settlements] = payTerm.mock.calls[0];
      expect(contract).toEqual({
        frequency: 'months',
        begin: dbTenant.beginDate,
        end: dbTenant.endDate,
        termination: undefined,
        discount: 5,
        vatRate: 0.2,
        properties: dbTenant.properties,
        rents: dbTenant.rents
      });
      expect(term).toEqual(TERM);
      expect(settlements.payments).toEqual([{ amount: 100, type: 'cash' }]);
      expect(settlements.debts).toEqual([
        { description: 'repairs', amount: 10 },
        { description: DESCRIPTION, amount: 100 }
      ]);
      // contract discounts are re-added by the pipeline: only settlements pass
      expect(settlements.discounts).toEqual([
        { origin: 'settlement', description: 'gesture', amount: 2 }
      ]);
      expect(settlements.description).toEqual('January rent');

      expect(tenantUpdateOneCalls[0]).toEqual({
        filter: { _id: TENANT_ID, realmId: REALM_ID },
        update: { $set: { rents: recomputedRents } }
      });

      const { filter, update } = regularizationFindOneAndUpdateCalls[0];
      expect(filter).toEqual({ _id: 'reg-1', realmId: REALM_ID });
      expect(update.$set).toMatchObject({
        appliedToTerm: TERM,
        appliedType: 'debt',
        appliedAmount: 100,
        appliedDescription: DESCRIPTION
      });

      const [regularization] = res.json.mock.calls[0];
      expect(regularization.appliedToTerm).toEqual(TERM);
      expect(regularization.computed).toEqual(computed);
    });

    it('posts a credit as a settlement discount', async () => {
      dbRegularization = storedRegularization();
      dbUpdatedRegularization = storedRegularization({ appliedToTerm: TERM });
      // tenant without stored frequency/discount: contract defaults kick in
      dbTenant = storedTenant();
      delete dbTenant.frequency;
      delete dbTenant.discount;
      adjustment = { type: 'discount', amount: 40 };

      await ChargeRegularizationManager.apply(applyReq(), makeRes());

      const [contract, , settlements] = payTerm.mock.calls[0];
      expect(contract.frequency).toEqual('months');
      expect(contract.discount).toEqual(0);
      expect(settlements.debts).toEqual([
        { description: 'repairs', amount: 10 }
      ]);
      expect(settlements.discounts).toEqual([
        { origin: 'settlement', description: 'gesture', amount: 2 },
        { origin: 'settlement', description: DESCRIPTION, amount: 40 }
      ]);
      expect(regularizationFindOneAndUpdateCalls[0].update.$set).toMatchObject({
        appliedType: 'discount',
        appliedAmount: 40
      });
    });
  });

  describe('unapply', () => {
    const applied = (overrides) =>
      storedRegularization({
        appliedToTerm: TERM,
        appliedType: 'debt',
        appliedAmount: 100,
        appliedDescription: DESCRIPTION,
        ...overrides
      });
    const unapplyReq = () => makeReq({ params: { id: 'reg-1' } });

    it('fails with 404 when it belongs to another realm', async () => {
      dbRegularization = null;
      const res = makeRes();

      await ChargeRegularizationManager.unapply(unapplyReq(), res);

      expect(res.sendStatus).toHaveBeenCalledWith(404);
    });

    it('refuses to unapply a regularization never applied', async () => {
      dbRegularization = storedRegularization();

      await expect(
        ChargeRegularizationManager.unapply(unapplyReq(), makeRes())
      ).rejects.toMatchObject({ status: 400 });
    });

    it('fails with 404 when the tenant is gone', async () => {
      dbRegularization = applied();
      dbTenant = null;
      const res = makeRes();

      await ChargeRegularizationManager.unapply(unapplyReq(), res);

      expect(res.sendStatus).toHaveBeenCalledWith(404);
    });

    it('removes only the first matching posted debt and recomputes', async () => {
      dbRegularization = applied();
      dbUpdatedRegularization = storedRegularization();
      dbTenant = storedTenant({
        debts: [
          { description: 'repairs', amount: 10 },
          // within the 0.005 rounding tolerance of the stored amount
          { description: DESCRIPTION, amount: 100.004 },
          { description: DESCRIPTION, amount: 100 }
        ]
      });
      const res = makeRes();

      await ChargeRegularizationManager.unapply(unapplyReq(), res);

      const [, term, settlements] = payTerm.mock.calls[0];
      expect(term).toEqual(TERM);
      expect(settlements.debts).toEqual([
        { description: 'repairs', amount: 10 },
        { description: DESCRIPTION, amount: 100 }
      ]);

      expect(tenantUpdateOneCalls[0]).toEqual({
        filter: { _id: TENANT_ID, realmId: REALM_ID },
        update: { $set: { rents: recomputedRents } }
      });

      const { filter, update } = regularizationFindOneAndUpdateCalls[0];
      expect(filter).toEqual({ _id: 'reg-1', realmId: REALM_ID });
      expect(update.$unset).toEqual({
        appliedToTerm: '',
        appliedType: '',
        appliedAmount: '',
        appliedDescription: ''
      });
      expect(update.$set.updatedDate).toBeInstanceOf(Date);

      const [regularization] = res.json.mock.calls[0];
      expect(regularization.appliedToTerm).toBeUndefined();
      expect(regularization.computed).toEqual(computed);
    });

    it('removes a posted settlement discount', async () => {
      dbRegularization = applied({
        appliedType: 'discount',
        appliedAmount: 40
      });
      dbUpdatedRegularization = storedRegularization();
      dbTenant = storedTenant({
        discounts: [
          { origin: 'contract', description: 'contract promo', amount: 3 },
          { origin: 'settlement', description: DESCRIPTION, amount: 40 }
        ]
      });

      await ChargeRegularizationManager.unapply(unapplyReq(), makeRes());

      const [, , settlements] = payTerm.mock.calls[0];
      expect(settlements.discounts).toEqual([]);
    });

    it('still clears the flags when the term has left the schedule', async () => {
      dbRegularization = applied({ appliedToTerm: 2099010100 });
      dbUpdatedRegularization = storedRegularization();
      const res = makeRes();

      await ChargeRegularizationManager.unapply(unapplyReq(), res);

      expect(payTerm).not.toHaveBeenCalled();
      expect(tenantUpdateOneCalls).toHaveLength(0);
      expect(regularizationFindOneAndUpdateCalls).toHaveLength(1);
      expect(res.json).toHaveBeenCalled();
    });
  });
});
