import { startBackends, startGateway } from './helpers.js';
import request from 'supertest';

let backends;
let gateway;

beforeAll(async () => {
  backends = await startBackends(['pdfgenerator']);
  gateway = await startGateway({ ...backends.config, PRODUCTION: false });
});

afterAll(() => backends.close());

it('reports unhealthy when a service is down', async () => {
  const res = await request(gateway).get('/health');

  expect(res.status).toBe(500);
});
