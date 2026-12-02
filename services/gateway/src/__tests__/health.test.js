import { startBackends, startGateway } from './helpers.js';
import request from 'supertest';

let backends;
let gateway;

beforeAll(async () => {
  backends = await startBackends();
  gateway = await startGateway({ ...backends.config, PRODUCTION: false });
});

afterAll(() => backends.close());

it('reports healthy when every service is', async () => {
  const res = await request(gateway).get('/health');

  expect(res.status).toBe(200);
  expect(res.text).toBe('OK');
});
