// The models' middleware against a real MongoDB: what every service relies on
// when it saves a document (hashed secrets, timestamps, the realm members an
// account registers).
import * as bcrypt from 'bcrypt';
import * as Collections from '../../dist/collections/index.js';
import mongoose from 'mongoose';
import { randomUUID } from 'crypto';
import { vi } from 'vitest';

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

beforeAll(async () => {
  mongoose.set('strictQuery', true);
  await mongoose.connect(
    `${process.env.IT_MONGO_URL}/it_${randomUUID().replaceAll('-', '')}`
  );
});

afterAll(async () => {
  await mongoose.connection.db.dropDatabase();
  await mongoose.disconnect();
});

describe('Account', () => {
  const newAccount = (fields = {}) =>
    new Collections.Account({
      firstname: 'Jane',
      lastname: 'Doe',
      email: `Jane.${randomUUID()}@Example.com`,
      password: 'Secret123',
      ...fields
    }).save();

  it('stores a lowercase email, a bcrypt hash and the creation date', async () => {
    const account = await newAccount();

    const stored = await Collections.Account.findById(account._id).lean();
    expect(stored.email).toBe(stored.email.toLowerCase());
    expect(stored.password).not.toBe('Secret123');
    expect(bcrypt.compareSync('Secret123', stored.password)).toBe(true);
    expect(stored.createdDate).toBeInstanceOf(Date);
  });

  it('hashes the password again only when it changes', async () => {
    const account = await newAccount();
    const { password: firstHash, createdDate } = account;

    account.firstname = 'Janet';
    await account.save();
    expect(account.password).toBe(firstHash);
    expect(account.createdDate).toEqual(createdDate);

    account.password = 'Another456';
    await account.save();
    expect(bcrypt.compareSync('Another456', account.password)).toBe(true);
  });

  it('marks the realm memberships of the new account as registered', async () => {
    const email = `member.${randomUUID()}@example.com`;
    const realm = await new Collections.Realm({
      name: 'Agency',
      members: [
        { name: '', email, role: 'renter', registered: false },
        {
          name: 'Other',
          email: 'other@example.com',
          role: 'renter',
          registered: false
        }
      ]
    }).save();

    await newAccount({ email });

    // the post-save hook does not hold the save back
    await vi.waitFor(async () => {
      const { members } = await Collections.Realm.findById(realm._id).lean();
      expect(members[0]).toMatchObject({
        email,
        registered: true,
        name: 'Jane Doe'
      });
      expect(members[1]).toMatchObject({ registered: false, name: 'Other' });
    });
  });
});

describe('Realm', () => {
  it('hashes an application secret once, when the application is added', async () => {
    const realm = await new Collections.Realm({
      name: 'Agency',
      applications: [
        {
          name: 'erp',
          role: 'administrator',
          clientId: 'id-1',
          clientSecret: 's3cr3t'
        }
      ]
    }).save();

    const [app] = realm.applications;
    expect(app.createdDate).toBeInstanceOf(Date);
    expect(bcrypt.compareSync('s3cr3t', app.clientSecret)).toBe(true);
    const hash = app.clientSecret;

    realm.name = 'Renamed agency';
    realm.applications.push({
      name: 'crm',
      role: 'renter',
      clientId: 'id-2',
      clientSecret: 'other'
    });
    await realm.save();

    const stored = await Collections.Realm.findById(realm._id).lean();
    expect(stored.applications[0].clientSecret).toBe(hash);
    expect(
      bcrypt.compareSync('other', stored.applications[1].clientSecret)
    ).toBe(true);
  });
});

// The collections that stamp their documents on every save
describe.each([
  ['ChargeRegularization', { realmId: 'realm-1', tenantId: 'tenant-1' }],
  ['Colocation', { realmId: 'realm-1', name: 'Shared flat' }],
  ['Document', { realmId: 'realm-1', name: 'Lease', type: 'text' }],
  ['Expense', { realmId: 'realm-1', amount: 120 }]
])('%s', (model, fields) => {
  it('sets createdDate once and updatedDate on every save', async () => {
    const doc = await new Collections[model](fields).save();
    const { createdDate, updatedDate } = doc;
    expect(createdDate).toBeInstanceOf(Date);
    expect(updatedDate).toEqual(createdDate);

    await tick();
    await doc.save();

    const stored = await Collections[model].findById(doc._id).lean();
    expect(stored.createdDate).toEqual(createdDate);
    expect(stored.updatedDate.getTime()).toBeGreaterThan(updatedDate.getTime());
  });
});

describe('Document findOneAndUpdate', () => {
  it('applies the update and returns the updated document', async () => {
    const doc = await new Collections.Document({
      realmId: 'realm-1',
      name: 'Lease',
      type: 'text'
    }).save();

    const updated = await Collections.Document.findOneAndUpdate(
      { _id: doc._id, realmId: 'realm-1' },
      { $set: { name: 'Renamed lease' } },
      { returnDocument: 'after' }
    );

    expect(updated.name).toBe('Renamed lease');
    expect(updated.createdDate).toEqual(doc.createdDate);
  });

  it('stamps the edit, even when the update carries the old date', async () => {
    const doc = await new Collections.Document({
      realmId: 'realm-1',
      name: 'Lease',
      type: 'text'
    }).save();
    await tick();

    // the pdfgenerator sets the edited document as the landlord app sent it,
    // dates included
    const updated = await Collections.Document.findOneAndUpdate(
      { _id: doc._id, realmId: 'realm-1' },
      { $set: { name: 'Renamed lease', updatedDate: doc.updatedDate } },
      { returnDocument: 'after' }
    );

    expect(updated.updatedDate.getTime()).toBeGreaterThan(
      doc.updatedDate.getTime()
    );
  });
});
