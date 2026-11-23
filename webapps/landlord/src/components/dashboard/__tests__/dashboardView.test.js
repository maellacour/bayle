const { dashboardView } = require('../dashboardView');

const loaded = (data) => ({ isLoading: false, isError: false, data });
const failed = () => ({ isLoading: false, isError: true, data: undefined });

const withData = {
  dashboard: loaded({ overview: { propertyCount: 2 } }),
  tenants: loaded([{ _id: 't1' }]),
  properties: loaded([{ _id: 'p1' }]),
  leases: loaded([{ _id: 'l1' }])
};

describe('dashboardView', () => {
  it('waits while any query is loading', () => {
    expect(
      dashboardView({
        ...withData,
        tenants: { isLoading: true, isError: false, data: undefined }
      })
    ).toBe('loading');
  });

  it('shows the dashboard of an account with data', () => {
    expect(dashboardView(withData)).toBe('ready');
  });

  it('shows the onboarding to an empty account', () => {
    expect(
      dashboardView({ ...withData, leases: loaded([]), tenants: loaded([]) })
    ).toBe('firstConnection');
  });

  // regression: a failed query has no data, like an empty account, and the
  // onboarding was shown to established landlords
  it('reports an error instead of the onboarding when a query failed', () => {
    expect(dashboardView({ ...withData, tenants: failed() })).toBe('error');
    expect(dashboardView({ ...withData, dashboard: failed() })).toBe('error');
  });
});
