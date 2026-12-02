// Prints a consolidated test-coverage table from the coverage-summary.json
// files the workspaces produce. Run the workspace test suites first:
//   yarn workspace @bayle/<name> run test
// then:
//   node scripts/coverage-report.mjs
import fs from 'fs';
import path from 'path';

const workspaces = [
  'services/common',
  'services/authenticator',
  'services/api',
  'services/emailer',
  'services/pdfgenerator',
  'services/tenantapi',
  'services/gateway'
];

const pad = (value, width) => String(value).padStart(width);

console.log(
  `${'workspace'.padEnd(26)}${pad('stmts', 8)}${pad('branch', 8)}${pad(
    'funcs',
    8
  )}${pad('lines', 8)}`
);
for (const workspace of workspaces) {
  const file = path.join(workspace, 'coverage', 'coverage-summary.json');
  if (!fs.existsSync(file)) {
    console.log(`${workspace.padEnd(26)}${pad('no coverage data', 32)}`);
    continue;
  }
  const { total } = JSON.parse(fs.readFileSync(file));
  console.log(
    `${workspace.padEnd(26)}${pad(total.statements.pct + '%', 8)}${pad(
      total.branches.pct + '%',
      8
    )}${pad(total.functions.pct + '%', 8)}${pad(total.lines.pct + '%', 8)}`
  );
}
