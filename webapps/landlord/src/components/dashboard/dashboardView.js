// Which dashboard to show. A failed query has no data, exactly like an empty
// account: check errors first, or an established landlord whose data failed
// to load would be shown the first-connection onboarding.
export function dashboardView({ dashboard, tenants, properties, leases }) {
  const queries = [dashboard, tenants, properties, leases];
  if (queries.some((query) => query.isLoading)) {
    return 'loading';
  }
  if (queries.some((query) => query.isError)) {
    return 'error';
  }
  if (
    !leases.data?.length ||
    !dashboard.data?.overview?.propertyCount ||
    !tenants.data?.length ||
    !properties.data?.length
  ) {
    return 'firstConnection';
  }
  return 'ready';
}
