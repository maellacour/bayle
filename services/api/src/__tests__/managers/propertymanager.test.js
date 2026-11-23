/* eslint-env node, mocha */
import { jest } from '@jest/globals';
import moment from 'moment';

const REALM_ID = 'realm-1';

let constructedProperty;
let savedProperties;
let dbProperty;
let dbProperties;
let dbTenants;
let propertyFindCalls;
let propertyFindOneCalls;
let propertyFindOneAndUpdateCalls;
let propertyDeleteManyCalls;
let tenantFindCalls;

class PropertyModel {
  constructor(doc) {
    constructedProperty = doc;
    Object.assign(this, doc);
    if (!this._id) {
      this._id = 'prop-new';
    }
  }

  async save() {
    savedProperties.push(this);
    return this;
  }
}
PropertyModel.find = (filter) => {
  propertyFindCalls.push(filter);
  return { sort: () => ({ lean: async () => dbProperties }) };
};
PropertyModel.findOne = (filter) => {
  propertyFindOneCalls.push(filter);
  return { lean: async () => dbProperty };
};
PropertyModel.findOneAndUpdate = (filter, update, options) => {
  propertyFindOneAndUpdateCalls.push({ filter, update, options });
  return { lean: async () => dbProperty };
};
PropertyModel.deleteMany = async (filter) => {
  propertyDeleteManyCalls.push(filter);
  return {};
};

jest.unstable_mockModule('@bayle/common', () => ({
  Collections: {
    Property: PropertyModel,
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
    constructor(message, statusCode) {
      super(message);
      this.statusCode = statusCode;
    }
  }
}));

// frontdata runs for real: the computed vacancy status is part of the contract
const PropertyManager = await import('../../managers/propertymanager.js');

const makeRes = () => ({ json: jest.fn(), sendStatus: jest.fn() });

const currentTenant = (propertyId) => ({
  _id: 'tenant-current',
  name: 'Alice',
  beginDate: moment().subtract(1, 'year').toDate(),
  endDate: moment().add(1, 'year').toDate(),
  properties: [{ propertyId }]
});

const endedTenant = (propertyId) => ({
  _id: 'tenant-ended',
  name: 'Bob',
  beginDate: moment().subtract(5, 'years').toDate(),
  endDate: moment().subtract(3, 'years').toDate(),
  terminationDate: moment().subtract(4, 'years').toDate(),
  properties: [{ propertyId }]
});

describe('propertymanager', () => {
  beforeEach(() => {
    constructedProperty = undefined;
    savedProperties = [];
    dbProperty = { _id: 'prop-1', name: 'Flat A', type: 'apartment' };
    dbProperties = [];
    dbTenants = [];
    propertyFindCalls = [];
    propertyFindOneCalls = [];
    propertyFindOneAndUpdateCalls = [];
    propertyDeleteManyCalls = [];
    tenantFindCalls = [];
  });

  describe('all', () => {
    it('lists realm properties with their computed occupancy', async () => {
      dbProperties = [
        { _id: 'prop-1', name: 'Flat A', type: 'apartment', price: 500 },
        { _id: 'prop-2', name: 'Parking', type: 'parking', price: 50 }
      ];
      dbTenants = [endedTenant('prop-1'), currentTenant('prop-1')];
      const res = makeRes();

      await PropertyManager.all({ realm: { _id: REALM_ID } }, res);

      expect(propertyFindCalls[0]).toEqual({ realmId: REALM_ID });
      expect(tenantFindCalls[0]).toEqual({
        realmId: REALM_ID,
        'properties.propertyId': { $in: ['prop-1', 'prop-2'] }
      });

      const [properties] = res.json.mock.calls[0];
      // the most recent occupant (Alice) wins over the historic one (Bob)
      expect(properties[0]).toMatchObject({
        _id: 'prop-1',
        status: 'occupied',
        available: false,
        occupantLabel: 'Alice'
      });
      expect(properties[0].occupancyHistory).toHaveLength(2);
      expect(properties[0].occupants).toEqual(['Alice']);
      // nobody ever lived in the parking
      expect(properties[1]).toMatchObject({
        _id: 'prop-2',
        status: 'vacant',
        available: true,
        occupantLabel: ''
      });
      expect(properties[1].occupancyHistory).toEqual([]);
      expect(properties[1].occupants).toEqual([]);
    });

    it('shows a property back on the market once its lease is over', async () => {
      dbProperties = [{ _id: 'prop-1', name: 'Flat A', type: 'apartment' }];
      dbTenants = [endedTenant('prop-1')];
      const res = makeRes();

      await PropertyManager.all({ realm: { _id: REALM_ID } }, res);

      const [properties] = res.json.mock.calls[0];
      expect(properties[0]).toMatchObject({
        status: 'vacant',
        available: true,
        occupantLabel: 'Bob'
      });
      expect(properties[0].occupants).toEqual([]);
    });
  });

  describe('add', () => {
    it('stores the property under the caller realm, not the body one', async () => {
      const res = makeRes();

      await PropertyManager.add(
        {
          realm: { _id: REALM_ID },
          body: { name: 'New flat', type: 'apartment', realmId: 'evil-realm' }
        },
        res
      );

      expect(constructedProperty.realmId).toEqual(REALM_ID);
      expect(constructedProperty.name).toEqual('New flat');
      expect(savedProperties).toHaveLength(1);
      // the fresh property has no tenant: it is born vacant
      const [property] = res.json.mock.calls[0];
      expect(property).toMatchObject({
        _id: 'prop-new',
        name: 'New flat',
        status: 'vacant',
        available: true
      });
    });
  });

  describe('update', () => {
    it('updates within the caller realm and returns the view model', async () => {
      dbProperty = { _id: 'prop-1', name: 'Renamed', type: 'apartment' };
      dbTenants = [currentTenant('prop-1')];
      const res = makeRes();

      await PropertyManager.update(
        {
          realm: { _id: REALM_ID },
          body: { _id: 'prop-1', name: 'Renamed', realmId: 'evil-realm' }
        },
        res
      );

      expect(propertyFindOneAndUpdateCalls[0].filter).toEqual({
        realmId: REALM_ID,
        _id: 'prop-1'
      });
      expect(propertyFindOneAndUpdateCalls[0].options).toEqual({ new: true });
      // regression: the raw body was the update document, so its realmId
      // moved the property to another organization
      expect(propertyFindOneAndUpdateCalls[0].update.realmId).toEqual(REALM_ID);
      const [property] = res.json.mock.calls[0];
      expect(property).toMatchObject({
        _id: 'prop-1',
        name: 'Renamed',
        status: 'occupied',
        occupantLabel: 'Alice'
      });
    });
  });

  describe('remove', () => {
    it('only deletes the requested ids inside the caller realm', async () => {
      const res = makeRes();

      await PropertyManager.remove(
        { realm: { _id: REALM_ID }, params: { ids: 'prop-1,prop-2' } },
        res
      );

      expect(propertyDeleteManyCalls[0]).toEqual({
        _id: { $in: ['prop-1', 'prop-2'] },
        realmId: REALM_ID
      });
      expect(res.sendStatus).toHaveBeenCalledWith(200);
    });
  });

  describe('one', () => {
    it('fetches the property scoped to the caller realm', async () => {
      dbProperty = { _id: 'prop-1', name: 'Flat A', type: 'apartment' };
      const res = makeRes();

      await PropertyManager.one(
        { realm: { _id: REALM_ID }, params: { id: 'prop-1' } },
        res
      );

      expect(propertyFindOneCalls[0]).toEqual({
        _id: 'prop-1',
        realmId: REALM_ID
      });
      const [property] = res.json.mock.calls[0];
      expect(property).toMatchObject({ _id: 'prop-1', status: 'vacant' });
    });
  });
});
