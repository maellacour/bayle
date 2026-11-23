// ***********************************************************
// This example support/index.js is processed and
// loaded automatically before your test files.
//
// This is a great place to put global configuration and
// behavior that modifies Cypress.
//
// You can change the location of this file or turn off
// automatically serving support files with the
// 'supportFile' configuration option.
//
// You can read more here:
// https://on.cypress.io/configuration
// ***********************************************************

import './commands';
import './i18n';

// The property map geocodes addresses with OpenStreetMap's Nominatim and
// draws OpenStreetMap tiles: answer both locally so the suite does not
// depend on (nor load) a third-party service.
beforeEach(() => {
  cy.intercept('GET', 'https://nominatim.openstreetmap.org/search*', {
    fixture: 'geocoding.json'
  });
  cy.intercept('GET', 'https://*.tile.openstreetmap.org/**', {
    fixture: 'tile.png'
  });
});
