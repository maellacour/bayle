/* eslint-env node, mocha */
// Test the compiled output (the source is TypeScript with no Jest transform
// configured). Pure charge-regularization maths: no mocks needed.
const {
  computeRegularization,
  equalShares,
  provisionsCalledInPeriod,
  recoverableTotal,
  regularizationAdjustment,
  sharesAreComplete,
  splitByShares,
  splitCommonCharges
} = await import('../../../dist/utils/charges.js');

// a rent term is a YYYYMMDDHH number
const rent = (term, charges) => ({ term, total: { charges } });

describe('provisionsCalledInPeriod', () => {
  it('returns 0 when the period is not fully defined', () => {
    const rents = [rent(2024010100, 50)];
    expect(provisionsCalledInPeriod(rents, undefined, '2024-12-31')).toEqual(0);
    expect(provisionsCalledInPeriod(rents, '2024-01-01', undefined)).toEqual(0);
    expect(provisionsCalledInPeriod(rents)).toEqual(0);
  });

  it('returns 0 for empty or missing rents', () => {
    expect(provisionsCalledInPeriod([], '2024-01-01', '2024-12-31')).toEqual(0);
    expect(provisionsCalledInPeriod(null, '2024-01-01', '2024-12-31')).toEqual(
      0
    );
  });

  it('sums the charges of the terms falling within the period', () => {
    const rents = [
      rent(2023120100, 10), // before the period
      rent(2024010100, 50),
      rent(2024020100, 50),
      rent(2024030100, 70) // after the period
    ];
    expect(provisionsCalledInPeriod(rents, '2024-01-01', '2024-02-28')).toEqual(
      100
    );
  });

  it('includes both period boundaries (whole days)', () => {
    const rents = [rent(2024010100, 50), rent(2024013100, 25)];
    expect(provisionsCalledInPeriod(rents, '2024-01-01', '2024-01-31')).toEqual(
      75
    );
  });

  it('treats terms without computed charges as 0', () => {
    const rents = [{ term: 2024010100 }, { term: 2024020100, total: {} }];
    expect(provisionsCalledInPeriod(rents, '2024-01-01', '2024-12-31')).toEqual(
      0
    );
  });

  it('rounds the sum to the cent', () => {
    const rents = [rent(2024010100, 10.004), rent(2024020100, 10.003)];
    expect(provisionsCalledInPeriod(rents, '2024-01-01', '2024-12-31')).toEqual(
      20.01
    );
  });
});

describe('recoverableTotal', () => {
  it('sums the recoverable lines only', () => {
    expect(
      recoverableTotal([
        { label: 'water', amount: 120.5, recoverable: true },
        { label: 'works', amount: 300, recoverable: false },
        { label: 'waste tax', amount: 79.5, recoverable: true }
      ])
    ).toEqual(200);
  });

  it('returns 0 for empty, missing or non-recoverable inputs', () => {
    expect(recoverableTotal()).toEqual(0);
    expect(recoverableTotal(null)).toEqual(0);
    expect(recoverableTotal([{ label: 'works', amount: 10 }])).toEqual(0);
  });

  it('treats missing amounts as 0 and rounds the total', () => {
    expect(
      recoverableTotal([
        { recoverable: true },
        { amount: 0.005, recoverable: true },
        { amount: 0.001, recoverable: true }
      ])
    ).toEqual(0.01);
  });
});

describe('computeRegularization', () => {
  const rents = [rent(2024010100, 50), rent(2024020100, 50)];

  it('reports a credit when provisions exceed the recoverable charges', () => {
    expect(
      computeRegularization(
        rents,
        [{ amount: 80, recoverable: true }],
        '2024-01-01',
        '2024-12-31'
      )
    ).toEqual({ provisionsCalled: 100, recoverableTotal: 80, balance: 20 });
  });

  it('reports a complement due when charges exceed the provisions', () => {
    expect(
      computeRegularization(
        rents,
        [{ amount: 130.5, recoverable: true }],
        '2024-01-01',
        '2024-12-31'
      )
    ).toEqual({
      provisionsCalled: 100,
      recoverableTotal: 130.5,
      balance: -30.5
    });
  });

  it('handles empty inputs', () => {
    expect(computeRegularization()).toEqual({
      provisionsCalled: 0,
      recoverableTotal: 0,
      balance: 0
    });
  });
});

describe('regularizationAdjustment', () => {
  it('posts nothing for a zero balance', () => {
    expect(regularizationAdjustment(0)).toBeNull();
    expect(regularizationAdjustment(0, 0.2)).toBeNull();
  });

  it('turns a complement due into a debt', () => {
    expect(regularizationAdjustment(-30.5)).toEqual({
      type: 'debt',
      amount: 30.5
    });
  });

  it('turns a credit into a settlement discount', () => {
    expect(regularizationAdjustment(60)).toEqual({
      type: 'discount',
      amount: 60
    });
  });

  it('stores the amount pre-VAT so the grand total matches the balance', () => {
    expect(regularizationAdjustment(-120, 0.2)).toEqual({
      type: 'debt',
      amount: 100
    });
    expect(regularizationAdjustment(60, 0.1)).toEqual({
      type: 'discount',
      amount: 54.55
    });
  });
});

describe('equalShares', () => {
  it('returns no shares for 0 or negative member counts', () => {
    expect(equalShares(0)).toEqual([]);
    expect(equalShares(-2)).toEqual([]);
    expect(equalShares()).toEqual([]);
  });

  it('splits evenly when 100 divides exactly', () => {
    expect(equalShares(1)).toEqual([100]);
    expect(equalShares(2)).toEqual([50, 50]);
    expect(equalShares(4)).toEqual([25, 25, 25, 25]);
  });

  it('lets the leading members absorb the rounding remainder', () => {
    expect(equalShares(3)).toEqual([33.34, 33.33, 33.33]);
    expect(equalShares(6)).toEqual([16.67, 16.67, 16.67, 16.67, 16.66, 16.66]);
  });

  it('always sums to exactly 100', () => {
    for (const n of [1, 2, 3, 5, 6, 7, 11, 12]) {
      const total = equalShares(n).reduce((sum, share) => sum + share, 0);
      expect(Math.round(total * 100) / 100).toEqual(100);
    }
  });
});

describe('splitByShares', () => {
  it('returns no parts when there are no shares', () => {
    expect(splitByShares(100, [])).toEqual([]);
    expect(splitByShares(100)).toEqual([]);
    expect(splitByShares(100, null)).toEqual([]);
  });

  it('splits an amount by the given percents', () => {
    expect(splitByShares(100, [50, 50])).toEqual([50, 50]);
    expect(splitByShares(90, [33.34, 33.33, 33.33])).toEqual([30, 30, 30]);
    expect(splitByShares(100, [70, 30])).toEqual([70, 30]);
  });

  it('distributes the leftover cents by largest remainder', () => {
    expect(splitByShares(0.01, [50, 50])).toEqual([0.01, 0]);
    expect(splitByShares(100, [33.33, 33.33, 33.33])).toEqual([
      33.34, 33.33, 33.33
    ]);
  });

  it('always sums the parts back to the amount', () => {
    for (const amount of [0.01, 0.05, 1, 99.99, 1234.56]) {
      const parts = splitByShares(amount, equalShares(3));
      const total = parts.reduce((sum, part) => sum + part, 0);
      expect(Math.round(total * 100) / 100).toEqual(amount);
    }
  });

  it('treats missing amounts and percents as 0', () => {
    expect(splitByShares(undefined, [100])).toEqual([0]);
    expect(splitByShares(100, [undefined, 100])).toEqual([0, 100]);
  });
});

describe('sharesAreComplete', () => {
  it('accepts percents summing to 100 within the rounding tolerance', () => {
    expect(sharesAreComplete([50, 50])).toBe(true);
    expect(sharesAreComplete([33.34, 33.33, 33.33])).toBe(true);
    expect(sharesAreComplete([null, 100])).toBe(true);
  });

  it('rejects incomplete or missing percents', () => {
    expect(sharesAreComplete([33.33, 33.33, 33.33])).toBe(false);
    expect(sharesAreComplete([50, 40])).toBe(false);
    expect(sharesAreComplete([])).toBe(false);
    expect(sharesAreComplete()).toBe(false);
    expect(sharesAreComplete(null)).toBe(false);
  });
});

describe('splitCommonCharges', () => {
  const members = [
    { tenantId: 'tenant-a', sharePercent: 50 },
    { tenantId: 'tenant-b', sharePercent: 50 }
  ];

  it('gives every member its quote-part of every line', () => {
    expect(
      splitCommonCharges(
        [
          { label: 'water', amount: 100, recoverable: true },
          { label: 'works', amount: 9.99, recoverable: false }
        ],
        members
      )
    ).toEqual({
      'tenant-a': [
        { label: 'water', amount: 50, recoverable: true },
        { label: 'works', amount: 5, recoverable: false }
      ],
      'tenant-b': [
        { label: 'water', amount: 50, recoverable: true },
        { label: 'works', amount: 4.99, recoverable: false }
      ]
    });
  });

  it('defaults the recoverable flag to true and the amount to 0', () => {
    expect(splitCommonCharges([{ label: 'water' }], members)).toEqual({
      'tenant-a': [{ label: 'water', amount: 0, recoverable: true }],
      'tenant-b': [{ label: 'water', amount: 0, recoverable: true }]
    });
  });

  it('returns empty line lists when there is nothing to split', () => {
    expect(splitCommonCharges([], members)).toEqual({
      'tenant-a': [],
      'tenant-b': []
    });
    expect(splitCommonCharges(null, members)).toEqual({
      'tenant-a': [],
      'tenant-b': []
    });
  });

  it('returns an empty map when there are no members', () => {
    expect(splitCommonCharges([{ amount: 10 }], [])).toEqual({});
    expect(splitCommonCharges([{ amount: 10 }], null)).toEqual({});
    expect(splitCommonCharges()).toEqual({});
  });

  it('treats a missing sharePercent as 0', () => {
    expect(
      splitCommonCharges(
        [{ label: 'water', amount: 10, recoverable: true }],
        [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b', sharePercent: 100 }]
      )
    ).toEqual({
      'tenant-a': [{ label: 'water', amount: 0, recoverable: true }],
      'tenant-b': [{ label: 'water', amount: 10, recoverable: true }]
    });
  });
});
