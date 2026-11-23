// Copies the pdf.js worker of the installed pdfjs-dist into public/, so the
// PDF viewer loads it from the app instead of a CDN: no third-party script in
// the landlord's browser, viewing works on offline installs, and the worker
// always matches the pdf.js version the viewer runs. Run from next.config.js
// so it happens on both `dev` and `build`.
const fs = require('fs');
const path = require('path');

const PDF_WORKER_FILE = 'pdf.worker.min.js';

function copyPdfWorker(targetDir) {
  const source = path.join(
    path.dirname(require.resolve('pdfjs-dist/package.json')),
    'build',
    PDF_WORKER_FILE
  );
  const target = path.join(targetDir, PDF_WORKER_FILE);
  fs.mkdirSync(targetDir, { recursive: true });
  fs.copyFileSync(source, target);
  return target;
}

module.exports = { PDF_WORKER_FILE, copyPdfWorker };
