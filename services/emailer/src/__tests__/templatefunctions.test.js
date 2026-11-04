import { fileURLToPath } from 'url';
import i18n from 'i18n';
import path from 'path';
import templateFunctions from '../utils/templatefunctions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

i18n.configure({
  locales: ['en'],
  directory: path.join(__dirname, '..', 'locales'),
  updateFiles: false
});

const fns = templateFunctions({ locale: 'en', currency: 'EUR' });

describe('template functions', () => {
  it('translates through i18n', () => {
    expect(fns.t('invoice')).toEqual('rent receipt');
  });

  it('formats decimal, currency and percent numbers', () => {
    expect(fns.formatNumber(1234.5)).toEqual('1,234.50');
    expect(fns.formatNumber(1234.5, 'currency')).toEqual('€1,234.50');
    expect(fns.formatNumber(0.1, 'percent')).toEqual('10.00%');
  });

  it('returns the raw value for an unknown style', () => {
    expect(fns.formatNumber(42, 'scientific')).toEqual(42);
  });

  it('formats dates with the localized format', () => {
    expect(fns.formatDate('15/06/2024', 'LL')).toEqual('June 15, 2024');
  });

  it('formats a term according to the lease time range', () => {
    expect(fns.formatTerm('2024030100', 'days')).toEqual('March 1, 2024');
    expect(fns.formatTerm('2024030600', 'weeks')).toEqual('Mar 3rd - 9th');
    expect(fns.formatTerm('2024030100', 'months')).toEqual('March 2024');
    expect(fns.formatTerm('2024030100', 'years')).toEqual('2024');
    expect(fns.formatTerm('2024030100', 'quarters')).toEqual('2024030100');
  });
});
