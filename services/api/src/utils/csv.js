// Spreadsheet formula injection: a cell beginning with = + - @ (or a
// tab/carriage return) executes as a formula when the export is opened in
// Excel or LibreOffice. Prefix such cells with a quote, which spreadsheet
// applications read as "treat as text".
export function escapeFormulaChars(row) {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      typeof value === 'string' && /^[=+\-@\t\r]/.test(value)
        ? `'${value}`
        : value
    ])
  );
}
