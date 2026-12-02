const path = require('path');
const nextTranslate = require('next-translate-plugin');
const { version } = require('./package.json');

// Parses CHANGELOG.md into the module the "What's new" panel loads. Done here
// so it runs for `dev` and `build` alike; it hands back a digest of the notes
// the app shell can compare without fetching them.
const changelog = require('./scripts/generatechangelog');

// Serves the pdf.js worker from public/ (see the script) for `dev` and `build`.
require('./scripts/copypdfworker').copyPdfWorker(
  path.join(__dirname, 'public')
);

module.exports = nextTranslate(
  {
    output: 'standalone',
    experimental: {
      externalDir: true
    },
    // the /_next/image optimizer endpoint is unused (plain <img> everywhere)
    // and is a recurring unauthenticated-RCE target: keep it disabled
    images: {
      unoptimized: true
    },
    env: {
      NEXT_PUBLIC_APP_VERSION: version,
      NEXT_PUBLIC_CHANGELOG_ID: changelog.id
    },
    turbopack: {
      resolveAlias: {
        // @react-pdf-viewer loads pdfjs-dist: its legacy build
        'pdfjs-dist': 'pdfjs-dist/legacy/build/pdf'
      }
    },
    // base path cannot be set at runtime: https://github.com/vercel/next.js/discussions/41769
    basePath: process.env.BASE_PATH || '',
    productionBrowserSourceMaps: true
  },
  {
    // next-translate's page loader as a Turbopack rule, Next 16's bundler
    turbopack: true
  }
);
