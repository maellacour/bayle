import { jest } from '@jest/globals';
import moment from 'moment';

let dbTenant;

// Collections.Tenant.findOne(...).populate(...).populate(...) ... awaited
const tenantQuery = () => {
  const query = {
    populate: () => query,
    then: (resolve, reject) => Promise.resolve(dbTenant).then(resolve, reject)
  };
  return query;
};

jest.unstable_mockModule('@bayle/common', () => ({
  Collections: { Tenant: { findOne: () => tenantQuery() } }
}));

const Rentcall = await import('../emailparts/data/rentcall/index.js');
const RentcallLastReminder = await import(
  '../emailparts/data/rentcall_last_reminder/index.js'
);
const RentcallReminder = await import(
  '../emailparts/data/rentcall_reminder/index.js'
);

const makeDbTenant = ({ term, timeRange, beginDate }) => ({
  rents: [{ term: Number(term) }],
  toObject: () => ({
    realmId: {
      name: 'Our Organization',
      isCompany: false,
      contacts: [],
      addresses: [],
      members: []
    },
    leaseId: { timeRange },
    contract: 'custom',
    reference: 'REF01',
    beginDate,
    endDate: new Date('2030-12-31'),
    properties: [],
    rents: [{ term: Number(term) }]
  })
});

const get = async ({ term, timeRange, beginDate }) => {
  dbTenant = makeDbTenant({ term, timeRange, beginDate });
  return await Rentcall.get('tenant-1', { term });
};

describe('rentcall email data - due date per lease time range', () => {
  it('is one month after the term for a yearly lease', async () => {
    const { dueDate, today, billingRef } = await get({
      term: '2024010100',
      timeRange: 'years',
      beginDate: new Date('2023-01-01')
    });

    expect(dueDate).toEqual('01/02/2024'); // thursday, no shift
    expect(today).toEqual('01/01/2024'); // past term: billed on the term day
    expect(billingRef).toEqual('01_24_REF01');
  });

  it('is ten days after the term for a monthly lease', async () => {
    const { dueDate, today, period } = await get({
      term: '2024030100',
      timeRange: 'months',
      beginDate: new Date('2024-01-01')
    });

    expect(dueDate).toEqual('11/03/2024'); // monday, no shift
    expect(today).toEqual('01/03/2024');
    expect(period).toEqual('2024030100');
  });

  it('is two days after the term for a weekly lease', async () => {
    const { dueDate, today } = await get({
      term: '2024030800', // friday
      timeRange: 'weeks',
      beginDate: new Date('2024-01-01')
    });

    // friday + 2 days lands on a sunday, shifted to monday
    expect(dueDate).toEqual('11/03/2024');
    expect(today).toEqual('08/03/2024');
  });

  it('is the term itself for a daily lease', async () => {
    const { dueDate } = await get({
      term: '2024030400', // monday
      timeRange: 'days',
      beginDate: new Date('2024-01-01')
    });

    expect(dueDate).toEqual('04/03/2024');
  });

  it('shifts a due date falling on a saturday back to friday', async () => {
    const { dueDate } = await get({
      term: '2024050100',
      timeRange: 'months',
      beginDate: new Date('2024-01-01')
    });

    // 2024-05-11 is a saturday
    expect(dueDate).toEqual('10/05/2024');
  });

  it('never sets the due date before the contract begin date', async () => {
    const { dueDate, today } = await get({
      term: '2024030100',
      timeRange: 'months',
      beginDate: new Date('2024-06-15')
    });

    expect(dueDate).toEqual('15/06/2024');
    expect(today).toEqual('01/03/2024');
  });

  it('bills on the current day when the due date is in the future', async () => {
    const before = moment().format('DD/MM/YYYY');
    const { today } = await get({
      term: '2099030100',
      timeRange: 'months',
      beginDate: new Date('2024-01-01')
    });
    const after = moment().format('DD/MM/YYYY');

    expect([before, after]).toContain(today);
  });
});

describe('rentcall reminder email data', () => {
  it('reuses the rentcall data builder for both reminders', () => {
    expect(RentcallReminder.get).toBe(Rentcall.get);
    expect(RentcallLastReminder.get).toBe(Rentcall.get);
  });
});
