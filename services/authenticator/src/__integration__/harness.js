// Starts the authenticator as production assembles it (Service bootstrap,
// trusted proxy, routes, error handler) on a database of its own and the
// shared Redis, without listening: supertest drives the express app
// directly. The emailer is a local server that records what it is asked to
// send, so the tests read the codes and links a user would receive.
import {
  Collections,
  EnvironmentConfig,
  Middlewares,
  Service
} from '@bayle/common';
import http from 'http';
import { randomUUID } from 'crypto';
import routes from '../routes/index.js';

export const SECRETS = {
  ACCESS_TOKEN_SECRET: 'integration-access-token-secret',
  REFRESH_TOKEN_SECRET: 'integration-refresh-token-secret',
  RESET_TOKEN_SECRET: 'integration-reset-token-secret',
  APPCREDZ_TOKEN_SECRET: 'integration-appcredz-token-secret'
};

async function startEmailer() {
  const sent = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      sent.push({ path: req.url, ...JSON.parse(body || '{}') });
      res.setHeader('content-type', 'application/json');
      res.end('[]');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, sent, url: `http://127.0.0.1:${server.address().port}` };
}

export async function startAuthenticator() {
  const emailer = await startEmailer();
  const service = Service.getInstance(
    new EnvironmentConfig({
      MONGO_URL: `${process.env.IT_MONGO_URL}/it_${randomUUID().replaceAll('-', '')}`,
      REDIS_URL: process.env.IT_REDIS_URL,
      ...SECRETS,
      CIPHER_KEY: 'integration-cipher-key',
      EMAILER_URL: emailer.url,
      SIGNUP: true,
      TOKEN_COOKIE_ATTRIBUTES: {
        httpOnly: true,
        sameSite: 'strict',
        secure: false,
        domain: 'localhost'
      }
    })
  );
  await service.init({ name: 'Authenticator', useMongo: true, useRedis: true });
  await service.mongoClient.connect();
  await service.redisClient.connect();
  service.expressServer.set('trust proxy', 1);
  service.expressServer.use(routes());
  service.expressServer.use(Middlewares.errorHandler);

  return {
    app: service.expressServer,
    // what the emailer was asked to send
    sent: emailer.sent,
    async stop() {
      await Collections.Account.db.dropDatabase();
      await service.mongoClient.disconnect();
      await service.redisClient.disconnect();
      await new Promise((resolve) => emailer.server.close(resolve));
    }
  };
}

// the value of a cookie set by the response, or undefined
export function cookieOf(res, name) {
  const header = (res.headers['set-cookie'] || []).find((cookie) =>
    cookie.startsWith(`${name}=`)
  );
  return header?.split(';')[0].slice(name.length + 1) || undefined;
}

export const uniqueEmail = (name) =>
  `${name}-${randomUUID().slice(0, 8)}@example.com`;
