import copyPdfWorkerScript from '../copypdfworker';
import fs from 'fs';
import os from 'os';
import path from 'path';

// a CommonJS script (next.config.js requires it)
const { PDF_WORKER_FILE, copyPdfWorker } = copyPdfWorkerScript;

const installedWorker = path.join(
  path.dirname(require.resolve('pdfjs-dist/package.json')),
  'build',
  PDF_WORKER_FILE
);

describe('copyPdfWorker', () => {
  let targetDir;

  beforeEach(() => {
    targetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfworker-'));
  });

  afterEach(() => {
    fs.rmSync(targetDir, { recursive: true, force: true });
  });

  // the viewer loads this file from the app: it must be the worker of the
  // installed pdf.js, byte for byte
  it('copies the worker of the installed pdfjs-dist', () => {
    const target = copyPdfWorker(targetDir);

    expect(target).toBe(path.join(targetDir, 'pdf.worker.min.js'));
    expect(
      fs.readFileSync(target).equals(fs.readFileSync(installedWorker))
    ).toBe(true);
  });

  it('creates the target directory and overwrites a stale copy', () => {
    const nested = path.join(targetDir, 'public');
    fs.mkdirSync(nested);
    fs.writeFileSync(path.join(nested, PDF_WORKER_FILE), 'stale worker');

    const target = copyPdfWorker(nested);

    expect(
      fs.readFileSync(target).equals(fs.readFileSync(installedWorker))
    ).toBe(true);
    expect(copyPdfWorker(path.join(targetDir, 'missing', 'dir'))).toBeTruthy();
  });

  // regression: `yarn dev` runs next as root in the container, and the copy
  // it writes in the bind-mounted public/ could not be overwritten by a
  // host-side jest or `next build`, which failed with EACCES
  it('replaces a stale copy it cannot write to', () => {
    const stale = path.join(targetDir, PDF_WORKER_FILE);
    fs.writeFileSync(stale, 'stale worker');
    fs.chmodSync(stale, 0o444);

    const target = copyPdfWorker(targetDir);

    expect(
      fs.readFileSync(target).equals(fs.readFileSync(installedWorker))
    ).toBe(true);
  });

  it('leaves an up-to-date copy untouched', () => {
    const target = copyPdfWorker(targetDir);
    fs.chmodSync(target, 0o444);
    const { ino, mtimeMs } = fs.statSync(target);

    copyPdfWorker(targetDir);

    expect(fs.statSync(target)).toMatchObject({ ino, mtimeMs });
  });

  it('serves no worker from a CDN anymore', () => {
    const viewer = fs.readFileSync(
      path.join(
        import.meta.dirname,
        '../../src/components/PdfViewer/PdfViewer.js'
      ),
      'utf8'
    );
    expect(viewer).not.toMatch(/unpkg\.com|cdn\.jsdelivr|cdnjs/);
    expect(viewer).toContain('pdf.worker.min.js');
  });
});
