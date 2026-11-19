// utils.js imports the axios-backed fetch helpers, irrelevant here
jest.mock('../../../utils/fetch', () => ({ setOrganizationId: jest.fn() }));

const { toOrganizationPart } = require('../utils');

const companyForm = {
  name: 'acme',
  isCompany: 'true',
  currency: 'EUR',
  locale: 'fr-FR',
  company: 'ACME SARL',
  ein: '123 456 789',
  dos: 'RCS Paris',
  legalRepresentative: 'Jane Doe',
  legalStructure: 'SARL',
  capital: '10000',
  signature: { name: 'signature.png' }
};

describe('toOrganizationPart', () => {
  // regression: on first access the form values were sent flat, so the
  // schema dropped company/ein/... and companies were created without
  // companyInfo (empty landlord name on documents, template crashes)
  it('nests the company fields under companyInfo for a company', () => {
    expect(toOrganizationPart(companyForm)).toEqual({
      name: 'acme',
      isCompany: true,
      currency: 'EUR',
      locale: 'fr-FR',
      companyInfo: {
        name: 'ACME SARL',
        ein: '123 456 789',
        dos: 'RCS Paris',
        legalRepresentative: 'Jane Doe',
        legalStructure: 'SARL',
        capital: '10000'
      }
    });
  });

  it('does not create companyInfo for an individual landlord', () => {
    const orgPart = toOrganizationPart({
      ...companyForm,
      isCompany: 'false'
    });

    expect(orgPart.isCompany).toBe(false);
    expect(orgPart).not.toHaveProperty('companyInfo');
    expect(orgPart).not.toHaveProperty('company');
  });

  it('keeps the existing company fields the form does not edit', () => {
    const orgPart = toOrganizationPart(companyForm, {
      vatNumber: 'FR123',
      name: 'Old name'
    });

    expect(orgPart.companyInfo.vatNumber).toBe('FR123');
    expect(orgPart.companyInfo.name).toBe('ACME SARL');
  });

  it('never carries the form signature value', () => {
    expect(toOrganizationPart(companyForm)).not.toHaveProperty('signature');
  });
});
