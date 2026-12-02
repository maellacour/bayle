// The gateway assembled by onStartUp in front of local http servers standing
// in for the services: each echoes the path and headers it received.
import { EnvironmentConfig, Middlewares, Service } from '@bayle/common';
import http from 'http';
import { onStartUp } from '../../dist/app.js';

export async function startBackend(name, { healthy = true } = {}) {
  const server = http.createServer((req, res) => {
    if (req.url.endsWith('/health')) {
      res.statusCode = healthy ? 200 : 503;
      return res.end(healthy ? 'OK' : 'down');
    }
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({ backend: name, path: req.url, headers: req.headers })
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

// the backends with the base paths of base.env
export async function startBackends(unhealthy = []) {
  const names = [
    'authenticator',
    'api',
    'tenantapi',
    'pdfgenerator',
    'emailer',
    'resetservice'
  ];
  const backends = Object.fromEntries(
    await Promise.all(
      names.map(async (name) => [
        name,
        await startBackend(name, { healthy: !unhealthy.includes(name) })
      ])
    )
  );
  return {
    config: {
      AUTHENTICATOR_URL: backends.authenticator.url,
      API_URL: `${backends.api.url}/api/v2`,
      TENANTAPI_URL: `${backends.tenantapi.url}/tenantapi`,
      PDFGENERATOR_URL: `${backends.pdfgenerator.url}/pdfgenerator`,
      EMAILER_URL: `${backends.emailer.url}/emailer`,
      RESETSERVICE_URL: backends.resetservice.url
    },
    close: () =>
      Promise.all(Object.values(backends).map((backend) => backend.close()))
  };
}

// once per test file: Service is a singleton
export async function startGateway(config) {
  const service = Service.getInstance(new EnvironmentConfig(config));
  await service.init({
    name: 'Gateway',
    useRequestParsers: false,
    exposeHealthCheck: false
  });
  await onStartUp(service.expressServer);
  service.expressServer.use(Middlewares.errorHandler);
  return service.expressServer;
}
