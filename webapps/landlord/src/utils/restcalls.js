import { apiFetcher } from '../utils/fetch';
import moment from 'moment';

export const QueryKeys = {
  DASHBOARD: 'dashboard',
  ORGANIZATIONS: 'organizations',
  PROPERTIES: 'properties',
  TENANTS: 'tenants',
  RENTS: 'rents',
  LEASES: 'leases'
};

// The stores catch their own request errors and answer { status } (or a bare
// status) instead of throwing: react-query would then record a failed request
// as a success with undefined data. Throw instead, keeping the HTTP status.
function unwrap(response) {
  if (response?.status !== 200) {
    const status = typeof response === 'number' ? response : response?.status;
    const error = new Error(`request failed with status ${status}`);
    error.status = status;
    throw error;
  }
  return response.data;
}

// Retry server and network errors, not client errors (4xx): a missing or
// forbidden resource will not appear by asking again.
export function shouldRetryQuery(failureCount, error) {
  if (error?.status >= 400 && error?.status < 500) {
    return false;
  }
  return failureCount < 3;
}

export async function fetchDashboard(store) {
  return unwrap(await store.dashboard.fetch());
}

export async function fetchOrganizations(store) {
  return unwrap(await store.organization.fetch());
}

export async function createOrganization({ store, organization }) {
  return unwrap(await store.organization.create(organization));
}

export async function updateOrganization({ store, organization }) {
  return unwrap(await store.organization.update(organization));
}

export async function createAppCredentials({ organization, expiryDate }) {
  const response = await apiFetcher().post('/authenticator/landlord/appcredz', {
    expiry: expiryDate,
    organizationId: organization._id
  });
  return response.data;
}

export async function fetchProperties(store) {
  return unwrap(await store.property.fetch());
}

export async function fetchTenants(store) {
  return unwrap(await store.tenant.fetch());
}

export async function fetchRents(store, yearMonth) {
  let period;
  if (yearMonth) {
    period = moment(yearMonth, 'YYYY.MM', true);
  }

  if (!period || !period.isValid()) {
    period = moment();
  }

  store.rent.setPeriod(period);

  return unwrap(await store.rent.fetch());
}

export async function fetchLeases(store) {
  return unwrap(await store.lease.fetch());
}

export async function updateLease({ store, lease }) {
  return unwrap(await store.lease.update(lease));
}
