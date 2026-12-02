import templateFunctions from '../utils/templatefunctions.js';

const en = () => templateFunctions({ locale: 'en', currency: 'USD' });

describe('t', () => {
  it('translates with the service locale files', () => {
    expect(en().t('Invoice')).toEqual('Invoice');
    expect(
      templateFunctions({ locale: 'fr-FR', currency: 'EUR' }).t('Invoice')
    ).toEqual('Quittance');
  });

  it('replaces the placeholders', () => {
    expect(en().t('Phone: {{phone}}', { phone: '555-0100' })).toEqual(
      'Phone: 555-0100'
    );
  });
});

describe('formatNumber', () => {
  it('formats decimals by default', () => {
    expect(en().formatNumber(1234.5)).toEqual('1,234.50');
  });

  it('formats currencies', () => {
    expect(en().formatNumber(1234.5, 'currency')).toEqual('$1,234.50');
  });

  it('formats percentages', () => {
    expect(en().formatNumber(0.2, 'percent')).toEqual('20.00%');
  });

  it('returns the value untouched for an unknown style', () => {
    expect(en().formatNumber(42, 'raw')).toEqual(42);
  });
});

describe('formatDate', () => {
  it('parses DD/MM/YYYY dates and renders the localized format', () => {
    expect(en().formatDate('15/01/2024', 'LL')).toEqual('January 15, 2024');
  });
});

describe('formatTerm', () => {
  it('renders a daily term as a full date', () => {
    expect(en().formatTerm('2024010100', 'days')).toEqual('January 1, 2024');
  });

  it('renders a weekly term as a day range', () => {
    const term = en().formatTerm('2024010100', 'weeks');
    expect(term).toContain('Jan');
    expect(term).toContain(' to ');
  });

  it('renders a monthly term as month and year', () => {
    expect(en().formatTerm('2024010100', 'months')).toEqual('January 2024');
  });

  it('renders a yearly term as the year', () => {
    expect(en().formatTerm('2024010100', 'years')).toEqual('2024');
  });

  it('returns the raw term for an unknown time range', () => {
    expect(en().formatTerm('2024010100', 'hours')).toEqual('2024010100');
  });
});
