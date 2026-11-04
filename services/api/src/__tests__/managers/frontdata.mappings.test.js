import * as FD from '../../managers/frontdata.js';
import moment from 'moment';

// Terms are built relative to the current month so the "term reached" logic
// stays deterministic whatever the day the suite runs.
const termOf = (m) => Number(m.format('YYYYMM') + '0100');

function rent({
  monthsAgo = 1,
  grandTotal = 1000,
  payment = 0,
  payments = [],
  discounts = [],
  debts = [],
  vats = [],
  balance = 0,
  preTaxAmount = 900,
  charges = 100
} = {}) {
  const termMoment = moment().subtract(monthsAgo, 'months').startOf('month');
  return {
    term: termOf(termMoment),
    month: termMoment.month() + 1,
    year: termMoment.year(),
    description: 'rent',
    payments,
    discounts,
    debts,
    vats,
    total: {
      balance,
      grandTotal,
      payment,
      discount: 0,
      preTaxAmount,
      charges
    }
  };
}

describe('toRentData', () => {
  it('aggregates settlements, debts and vats into the view model', () => {
    const data = FD.toRentData(
      rent({
        payment: 500,
        payments: [
          { amount: 300, type: 'transfer' },
          { amount: 200, type: 'cash' }
        ],
        discounts: [
          { origin: 'settlement', amount: 50, description: 'gesture' },
          { origin: 'contract', amount: 20, description: 'lease discount' }
        ],
        debts: [{ amount: 30, description: 'repair' }],
        vats: [{ origin: 'contract', rate: 0.2, amount: 200 }]
      })
    );

    expect(data.hasMultiplePayments).toBe(true);
    // settlement amounts are stored pre-tax and displayed with vat
    expect(data.promo).toBe(60);
    expect(data.notepromo).toBe('gesture\n');
    expect(data.extracharge).toBe(36);
    expect(data.noteextracharge).toBe('repair\n');
    // contract discount comes off the pre-tax total
    expect(data.totalWithoutVatAmount).toBe(900 + 100 - 20);
    expect(data.vatAmount).toBe(200);
    expect(data.status).toBe('partiallypaid');
  });

  it('keeps settlement amounts untouched when the contract has no vat', () => {
    const data = FD.toRentData(
      rent({
        discounts: [{ origin: 'settlement', amount: 50, description: 'g' }],
        debts: [{ amount: 30, description: 'r' }]
      })
    );

    expect(data.promo).toBe(50);
    expect(data.extracharge).toBe(30);
    expect(data.vatAmount).toBe(0);
  });

  it('flags a fully paid term as paid and an untouched one as notpaid', () => {
    expect(FD.toRentData(rent({ grandTotal: 500, payment: 500 })).status).toBe(
      'paid'
    );
    expect(FD.toRentData(rent({ grandTotal: 500, payment: 0 })).status).toBe(
      'notpaid'
    );
  });

  it('leaves a future term without payment status', () => {
    const data = FD.toRentData(rent({ monthsAgo: -2 }));
    expect(data.status).toBe('');
  });

  it('counts the consecutive unpaid months of the occupant', () => {
    const paidRent = rent({ monthsAgo: 3, grandTotal: 1000, payment: 1000 });
    const partiallyPaid = rent({ monthsAgo: 2, grandTotal: 1000, payment: 400 });
    partiallyPaid.payments = [{ amount: 400, type: 'transfer' }];
    const unpaid = rent({ monthsAgo: 1, grandTotal: 1000, payment: 0 });
    const occupant = {
      _id: 'tenant-1',
      name: 'Alice',
      rents: [paidRent, partiallyPaid, unpaid]
    };

    const data = FD.toRentData(unpaid, occupant);

    // counting stops at the fully paid term
    expect(data.countMonthNotPaid).toBe(2);
    expect(data.paymentStatus.map(({ status }) => status)).toEqual([
      'partiallypaid',
      'notpaid'
    ]);
    expect(data.uid).toBe(`tenant-1|${unpaid.month}|${unpaid.year}`);
    expect(data.occupant.name).toBe('Alice');
  });

  it('stops counting unpaid months at the last fully settled term', () => {
    const paid = rent({ monthsAgo: 1, grandTotal: 1000, payment: 1000 });
    const older = rent({ monthsAgo: 2, grandTotal: 1000, payment: 0 });
    const future = rent({ monthsAgo: -1, grandTotal: 1000, payment: 0 });
    const occupant = {
      _id: 'tenant-1',
      name: 'Alice',
      rents: [older, paid, future]
    };

    const data = FD.toRentData(paid, occupant);

    // the settled term clears the arrears; the future one is not counted
    expect(data.countMonthNotPaid).toBe(0);
    expect(data.paymentStatus).toEqual([]);
  });

  it('summarizes the emails sent for the term', () => {
    const unpaid = rent({ monthsAgo: 1 });
    const occupant = { _id: 'tenant-1', name: 'Alice', rents: [unpaid] };
    const emailStatus = {
      rentcall: [
        { sentTo: 'a@b.c', sentDate: '2026-01-05' },
        { sentTo: 'a@b.c', sentDate: '2026-01-01' }
      ],
      rentcall_reminder: [{ sentTo: 'a@b.c', sentDate: '2026-01-10' }],
      rentcall_last_reminder: [{ sentTo: 'a@b.c', sentDate: '2026-01-15' }],
      invoice: []
    };

    const data = FD.toRentData(unpaid, occupant, emailStatus);

    expect(data.emailStatus.status).toEqual({
      rentcall: true,
      rentcall_reminder: true,
      rentcall_last_reminder: true,
      invoice: false
    });
    expect(data.emailStatus.last.rentcall.sentDate).toBe('2026-01-05');
    expect(data.emailStatus.last.invoice).toBeUndefined();
    expect(data.emailStatus.count.rentcall).toBe(2);
    expect(data.emailStatus.count.allRentcall).toBe(4);
    expect(data.emailStatus.count.invoice).toBe(0);
  });
});

describe('toOccupantData', () => {
  function occupant(overrides = {}) {
    return {
      _id: 'tenant-1',
      name: 'Alice',
      beginDate: new Date(2025, 0, 1),
      endDate: new Date(2026, 11, 31),
      ...overrides
    };
  }

  it('formats the guaranty and termination dates', () => {
    const data = FD.toOccupantData(
      occupant({
        terminationDate: new Date(2026, 5, 30),
        guarantyDate: new Date(2025, 0, 2),
        guarantyPaybackDate: new Date(2026, 6, 15),
        guaranty: '900',
        vatRatio: '0.2',
        discount: '10'
      })
    );

    expect(data.terminationDate).toBe('30/06/2026');
    expect(data.guarantyDate).toBe('02/01/2025');
    expect(data.guarantyPaybackDate).toBe('15/07/2026');
    expect(data.guaranty).toBe(900);
    expect(data.vatRatio).toBe(0.2);
    expect(data.discount).toBe(10);
  });

  it('collects the contact emails, lowercased', () => {
    const data = FD.toOccupantData(
      occupant({
        contacts: [
          { name: 'A', email: 'John@Doe.com' },
          { name: 'B' },
          { name: 'C', email: 'jane@doe.com' }
        ]
      })
    );

    expect(data.contactEmails).toEqual(['john@doe.com', 'jane@doe.com']);
    expect(data.hasContactEmails).toBe(true);
  });

  it('totals the rented properties, splitting offices from parkings', () => {
    const data = FD.toOccupantData(
      occupant({
        discount: 50,
        vatRatio: 0.1,
        properties: [
          {
            // populated reference: the ref carries the property document
            propertyId: { _id: 'p1', type: 'office', surface: 40, price: 800 },
            rent: 800,
            entryDate: new Date(2025, 0, 1),
            exitDate: new Date(2026, 11, 31),
            expenses: [
              {
                title: 'charges',
                amount: 100,
                beginDate: new Date(2025, 0, 1),
                endDate: new Date(2026, 11, 31)
              },
              // no dates: falls back to the occupancy window
              { title: 'water', amount: 20 }
            ]
          },
          {
            propertyId: 'p2',
            property: { _id: 'p2', type: 'parking', price: 100 },
            rent: 100,
            expenses: []
          }
        ]
      })
    );

    expect(data.office).toEqual({ surface: 40, price: 800 });
    expect(data.parking).toEqual({ price: 100 });
    expect(data.rental).toBe(900);
    expect(data.expenses).toBe(120);
    expect(data.preTaxTotal).toBe(900 + 120 - 50);
    expect(data.vat).toBeCloseTo(97);
    expect(data.total).toBeCloseTo(1067);
    // the populated reference was flattened back to an id + snapshot
    expect(data.properties[0].propertyId).toBe('p1');
    expect(data.properties[0].property._id).toBe('p1');
    expect(data.properties[0].entryDate).toBe('01/01/2025');
    expect(data.properties[0].exitDate).toBe('31/12/2026');
    expect(data.properties[0].expenses[1].beginDate).toBe('01/01/2025');
    expect(data.properties[0].expenses[1].endDate).toBe('31/12/2026');
  });

  it('derives the payment aggregates from the rents', () => {
    const data = FD.toOccupantData(
      occupant({
        endDate: moment().add(6, 'months').toDate(),
        rents: [
          {
            term: termOf(moment().subtract(1, 'months')),
            payments: [{ amount: 400 }],
            discounts: [],
            total: { grandTotal: 1000, payment: 400 }
          },
          {
            term: termOf(moment().add(1, 'months')),
            payments: [],
            discounts: [],
            total: { grandTotal: 1000, payment: 0 }
          }
        ]
      })
    );

    expect(data.hasPayments).toBe(true);
    expect(data.totalPaid).toBe(400);
    // only the term reached counts: 600 still owed
    expect(data.balance).toBe(600);
    expect(data.rents).toBeUndefined();
  });
});

describe('toProperty', () => {
  const property = {
    _id: 'p1',
    type: 'office',
    name: 'Office 1',
    description: 'main office',
    surface: 40,
    phone: '0102030405',
    digicode: 'A1',
    address: { city: 'Paris' },
    price: 800,
    location: 'Paris'
  };

  it('reports an unoccupied property as vacant', () => {
    const data = FD.toProperty(property);

    expect(data).toMatchObject({
      _id: 'p1',
      name: 'Office 1',
      price: 800,
      available: true,
      status: 'vacant',
      occupantLabel: ''
    });
    expect(data.occupancyHistory).toEqual([]);
    expect(data.occupants).toEqual([]);
  });

  it('reports the current occupant and flags the property occupied', () => {
    const occupant = {
      _id: 't1',
      name: 'Alice',
      entryDate: moment().subtract(1, 'years').toDate(),
      exitDate: moment().add(1, 'years').toDate(),
      beginDate: moment().subtract(1, 'years').toDate(),
      endDate: moment().add(1, 'years').toDate()
    };

    const data = FD.toProperty(property, occupant, [occupant]);

    expect(data.available).toBe(false);
    expect(data.status).toBe('occupied');
    expect(data.occupantLabel).toBe('Alice');
    expect(data.occupancyHistory).toHaveLength(1);
    expect(data.occupancyHistory[0].name).toBe('Alice');
    expect(data.occupants).toEqual(['Alice']);
  });

  it('frees the property once the last occupancy is over', () => {
    const past = {
      _id: 't1',
      name: 'Bob',
      entryDate: moment().subtract(2, 'years').toDate(),
      exitDate: moment().subtract(1, 'years').toDate(),
      beginDate: moment().subtract(2, 'years').toDate(),
      endDate: moment().subtract(2, 'years').toDate(),
      terminationDate: moment().subtract(1, 'years').toDate()
    };

    const data = FD.toProperty(property, past, [past]);

    expect(data.available).toBe(true);
    expect(data.status).toBe('vacant');
    // the lapsed stay remains in the history but not among current occupants
    expect(data.occupancyHistory).toHaveLength(1);
    expect(data.occupants).toEqual([]);
  });
});
