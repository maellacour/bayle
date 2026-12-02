/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  experimental: {
    externalDir: true
  },
  // the /_next/image optimizer endpoint is a recurring unauthenticated-RCE
  // target: serve the few local illustrations as-is instead
  images: {
    unoptimized: true
  },
  basePath: process.env.BASE_PATH || '',
  productionBrowserSourceMaps: true
};

module.exports = nextConfig;
