// The tenant portal sends visitors to their language from Accept-Language.
// Plain requests: nothing here depends on the database or on DEMO_MODE.
describe('Tenant portal language redirect', () => {
  const portal = () => `${Cypress.env('GATEWAY_BASEURL')}/tenant`;

  const redirectFor = (acceptLanguage) =>
    cy
      .request({
        url: portal(),
        headers: { 'accept-language': acceptLanguage },
        followRedirect: false
      })
      .then(({ status, redirectedToUrl }) => {
        expect(status).to.eq(307);
        return new URL(redirectedToUrl).pathname;
      });

  it('follows the browser preference', () => {
    redirectFor('de-DE,de;q=0.9').should('eq', '/tenant/de-DE');
  });

  // regression: '*' (also what a request without the header gets) and
  // malformed tags crashed the middleware, answering 500
  it('falls back to English when no language is usable', () => {
    redirectFor('*').should('eq', '/tenant/en');
    redirectFor('!!not a language!!').should('eq', '/tenant/en');
  });

  it('skips the wildcard among real preferences', () => {
    redirectFor('de-DE,*;q=0.5').should('eq', '/tenant/de-DE');
  });
});
