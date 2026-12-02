import {
  createOrganization,
  fetchOrganizations,
  fetchRents,
  fetchTenants,
  shouldRetryQuery
} from '../restcalls';
import { vi } from 'vitest';

// restcalls.js imports the axios-backed fetch helpers, irrelevant here
// (vi.mock is hoisted above the imports)
vi.mock('../fetch', () => ({ apiFetcher: vi.fn() }));

describe('store-backed calls', () => {
  it('return the data of a successful store request', async () => {
    const store = {
      tenant: { fetch: async () => ({ status: 200, data: [{ _id: 't1' }] }) }
    };

    await expect(fetchTenants(store)).resolves.toEqual([{ _id: 't1' }]);
  });

  // regression: the stores answer { status } on failure, which react-query
  // recorded as a success with undefined data (an established landlord was
  // then shown the first-connection onboarding)
  it('throw with the HTTP status when the store request failed', async () => {
    const store = { tenant: { fetch: async () => ({ status: 503 }) } };

    await expect(fetchTenants(store)).rejects.toMatchObject({ status: 503 });
  });

  it('handle a store answering a bare status', async () => {
    // Organization.fetch returns the status number itself on failure
    const store = { organization: { fetch: async () => 500 } };

    await expect(fetchOrganizations(store)).rejects.toMatchObject({
      status: 500
    });
  });

  it('make failed mutations reject', async () => {
    const store = { organization: { create: async () => ({ status: 409 }) } };

    await expect(
      createOrganization({ store, organization: { name: 'x' } })
    ).rejects.toMatchObject({ status: 409 });
  });

  it('still set the rent period before fetching', async () => {
    const setPeriod = vi.fn();
    const store = {
      rent: { setPeriod, fetch: async () => ({ status: 200, data: [] }) }
    };

    await fetchRents(store, '2026.03');

    expect(setPeriod.mock.calls[0][0].format('YYYY.MM')).toBe('2026.03');
  });
});

describe('shouldRetryQuery', () => {
  it('does not retry client errors', () => {
    for (const status of [400, 401, 403, 404, 409, 422]) {
      expect(shouldRetryQuery(0, { status })).toBe(false);
    }
  });

  it('retries server and network errors up to 3 times', () => {
    expect(shouldRetryQuery(0, { status: 500 })).toBe(true);
    expect(shouldRetryQuery(2, { status: 503 })).toBe(true);
    expect(shouldRetryQuery(3, { status: 503 })).toBe(false);
    expect(shouldRetryQuery(0, new Error('Network Error'))).toBe(true);
  });
});
