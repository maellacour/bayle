import { startBackends, startGateway } from './helpers.js';
import request from 'supertest';

let backends;
let gateway;

beforeAll(async () => {
  backends = await startBackends();
  gateway = await startGateway({ ...backends.config, PRODUCTION: true });
});

afterAll(() => backends.close());

describe('in production', () => {
  // the reset service wipes the databases
  it('does not expose the reset service', async () => {
    const res = await request(gateway).delete('/api/reset');

    expect(res.body.backend).not.toBe('resetservice');
  });

  it('does not wait for the reset service to report healthy', async () => {
    const res = await request(gateway).get('/health');

    expect(res.status).toBe(200);
  });
});
