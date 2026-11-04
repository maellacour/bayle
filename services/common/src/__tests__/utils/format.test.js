/* eslint-env node, mocha */
// Test the compiled output (the source is TypeScript with no Jest transform
// configured).
const { formatCurrency, formatNumber } = await import(
  '../../../dist/utils/format.js'
);

describe('formatNumber', () => {
  it('formats decimals with 2 fraction digits by default', () => {
    expect(formatNumber('en', 1234.5)).toEqual('1,234.50');
    expect(formatNumber('en', 0)).toEqual('0.00');
  });

  it('honors the minimumFractionDigits parameter', () => {
    expect(formatNumber('en', 1.5, 'decimal', 0)).toEqual('1.5');
    expect(formatNumber('en', 1, 'decimal', 3)).toEqual('1.000');
  });

  it('formats percents', () => {
    expect(formatNumber('en', 0.25, 'percent')).toEqual('25.00%');
    expect(formatNumber('en', 0.1, 'percent', 0)).toEqual('10%');
  });

  it('returns the value untouched for an unknown style', () => {
    expect(formatNumber('en', 5, 'scientific')).toEqual(5);
  });
});

describe('formatCurrency', () => {
  it('formats an amount in the given currency', () => {
    expect(formatCurrency('en', 'USD', 1234.5)).toEqual('$1,234.50');
    expect(formatCurrency('en', 'EUR', 10)).toEqual('€10.00');
  });

  it('honors the minimumFractionDigits parameter', () => {
    expect(formatCurrency('en', 'USD', 10, 0)).toEqual('$10');
  });
});
