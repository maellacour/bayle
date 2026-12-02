// The tenant portal reads its runtime configuration (gateway URL, base path,
// demo mode) from public/__ENV.js, written when the container starts.
describe('Tenant portal runtime configuration', () => {
  it('loads the runtime environment before the app starts', () => {
    // a hydration error or a missing value fails the visit or the form
    cy.visit(`${Cypress.env('GATEWAY_BASEURL')}/tenant/en/signin`);
    cy.window()
      .its('__ENV')
      .should(
        'include.keys',
        'NEXT_PUBLIC_BASE_PATH',
        'NEXT_PUBLIC_DEMO_MODE',
        'NEXT_PUBLIC_GATEWAY_URL'
      );
    cy.get('input[name="email"]').should('be.visible');
  });
});
