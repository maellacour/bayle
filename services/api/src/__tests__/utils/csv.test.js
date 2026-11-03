import { escapeFormulaChars } from '../../utils/csv.js';
import { Parser } from 'json2csv';

describe('escapeFormulaChars', () => {
  it('quotes cells starting with a formula character', () => {
    expect(
      escapeFormulaChars({
        a: '=HYPERLINK("http://evil")',
        b: '+1',
        c: '-1',
        d: '@cmd',
        e: '\tcmd',
        f: '\rcmd'
      })
    ).toEqual({
      a: '\'=HYPERLINK("http://evil")',
      b: "'+1",
      c: "'-1",
      d: "'@cmd",
      e: "'\tcmd",
      f: "'\rcmd"
    });
  });

  it('leaves ordinary values untouched', () => {
    expect(
      escapeFormulaChars({ name: 'John = Doe', amount: 10, empty: '' })
    ).toEqual({ name: 'John = Doe', amount: 10, empty: '' });
  });

  it('is applied by the csv parser transform', () => {
    const parser = new Parser({
      fields: ['tenant', 'amount'],
      delimiter: ';',
      transforms: [escapeFormulaChars]
    });

    const csv = parser.parse([{ tenant: '=cmd|calc', amount: 10 }]);

    expect(csv).toContain("'=cmd|calc");
  });
});
