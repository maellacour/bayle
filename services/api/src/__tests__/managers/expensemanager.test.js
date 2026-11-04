/* eslint-env node, mocha */
import { jest } from '@jest/globals';

// Capture what the manager tries to persist / query so we can assert the
// realmId boundary is enforced and only whitelisted fields survive.
let captured;
let findFilter;
let updateCall;
let findOneFilter;
let deleteFilter;
let updateResult;
let findOneResult;
const saveMock = jest.fn().mockResolvedValue(undefined);

class FakeExpense {
  constructor(doc) {
    captured = doc;
    Object.assign(this, doc);
  }
  save() {
    return saveMock();
  }
  toObject() {
    return { ...captured, _id: 'generated-id' };
  }
  static find(filter) {
    findFilter = filter;
    return { sort: () => ({ lean: () => Promise.resolve([]) }) };
  }
  static findOneAndUpdate(filter, update) {
    updateCall = { filter, update };
    return { lean: () => Promise.resolve(updateResult) };
  }
  static findOne(filter) {
    findOneFilter = filter;
    return { lean: () => Promise.resolve(findOneResult) };
  }
  static deleteMany(filter) {
    deleteFilter = filter;
    return Promise.resolve({ acknowledged: true });
  }
}

jest.unstable_mockModule('@bayle/common', () => ({
  Collections: { Expense: FakeExpense }
}));

const ExpenseManager = await import('../../managers/expensemanager.js');

describe('expensemanager', () => {
  afterEach(() => {
    captured = undefined;
    findFilter = undefined;
    updateCall = undefined;
    findOneFilter = undefined;
    deleteFilter = undefined;
    updateResult = undefined;
    findOneResult = undefined;
    jest.clearAllMocks();
  });

  it('add forces realmId from the authenticated realm and ignores a spoofed one', async () => {
    const req = {
      realm: { _id: 'realm-1' },
      body: {
        realmId: 'attacker-realm',
        propertyId: 'prop-1',
        category: 'works',
        amount: 100,
        date: '2026-01-01',
        description: 'roof repair'
      }
    };
    const res = { json: jest.fn() };

    await ExpenseManager.add(req, res);

    expect(captured.realmId).toBe('realm-1');
    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ realmId: 'realm-1', propertyId: 'prop-1' })
    );
  });

  it('add drops non-editable fields (no client-set _id, source or arbitrary keys)', async () => {
    const req = {
      realm: { _id: 'realm-1' },
      body: {
        _id: 'spoofed-id',
        source: 'bank_transaction',
        transactionId: 'tx-1',
        bogus: 'x',
        propertyId: 'prop-1',
        category: 'insurance',
        amount: 42,
        date: '2026-02-02'
      }
    };
    const res = { json: jest.fn() };

    await ExpenseManager.add(req, res);

    expect(captured._id).toBeUndefined();
    expect(captured.source).toBeUndefined();
    expect(captured.transactionId).toBeUndefined();
    expect(captured.bogus).toBeUndefined();
    expect(captured.category).toBe('insurance');
  });

  it('all scopes the query to the realm (and optional propertyId)', async () => {
    const req = {
      realm: { _id: 'realm-1' },
      query: { propertyId: 'prop-1' }
    };
    const res = { json: jest.fn() };

    await ExpenseManager.all(req, res);

    expect(findFilter).toEqual({ realmId: 'realm-1', propertyId: 'prop-1' });
    expect(res.json).toHaveBeenCalledWith([]);
  });

  it('all scopes to the realm alone when no propertyId is given', async () => {
    const req = { realm: { _id: 'realm-1' }, query: {} };
    const res = { json: jest.fn() };

    await ExpenseManager.all(req, res);

    expect(findFilter).toEqual({ realmId: 'realm-1' });
  });

  it('update scopes to the realm, whitelists fields and stamps updatedDate', async () => {
    updateResult = { _id: 'exp-1', amount: 200 };
    const req = {
      realm: { _id: 'realm-1' },
      body: { _id: 'exp-1', realmId: 'attacker', amount: 200, bogus: 'x' }
    };
    const res = { json: jest.fn() };

    await ExpenseManager.update(req, res);

    expect(updateCall.filter).toEqual({ realmId: 'realm-1', _id: 'exp-1' });
    expect(updateCall.update.amount).toBe(200);
    expect(updateCall.update.realmId).toBeUndefined();
    expect(updateCall.update.bogus).toBeUndefined();
    expect(updateCall.update.updatedDate).toBeInstanceOf(Date);
    expect(res.json).toHaveBeenCalledWith(updateResult);
  });

  it('update returns 404 when the expense is not in the realm', async () => {
    updateResult = null;
    const res = { sendStatus: jest.fn(), json: jest.fn() };

    await ExpenseManager.update(
      { realm: { _id: 'realm-1' }, body: { _id: 'missing' } },
      res
    );

    expect(res.sendStatus).toHaveBeenCalledWith(404);
    expect(res.json).not.toHaveBeenCalled();
  });

  it('one scopes the lookup to the realm', async () => {
    findOneResult = { _id: 'exp-1' };
    const res = { json: jest.fn(), sendStatus: jest.fn() };

    await ExpenseManager.one(
      { realm: { _id: 'realm-1' }, params: { id: 'exp-1' } },
      res
    );

    expect(findOneFilter).toEqual({ _id: 'exp-1', realmId: 'realm-1' });
    expect(res.json).toHaveBeenCalledWith(findOneResult);
  });

  it('one returns 404 for an expense outside the realm', async () => {
    findOneResult = null;
    const res = { json: jest.fn(), sendStatus: jest.fn() };

    await ExpenseManager.one(
      { realm: { _id: 'realm-1' }, params: { id: 'foreign' } },
      res
    );

    expect(res.sendStatus).toHaveBeenCalledWith(404);
  });

  it('remove deletes only the given ids within the realm', async () => {
    const res = { sendStatus: jest.fn() };

    await ExpenseManager.remove(
      { realm: { _id: 'realm-1' }, params: { ids: 'exp-1,exp-2' } },
      res
    );

    expect(deleteFilter).toEqual({
      _id: { $in: ['exp-1', 'exp-2'] },
      realmId: 'realm-1'
    });
    expect(res.sendStatus).toHaveBeenCalledWith(200);
  });
});
