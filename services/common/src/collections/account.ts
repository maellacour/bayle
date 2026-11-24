import * as bcrypt from 'bcrypt';
import { CollectionTypes } from '@bayle/types';
import mongoose from 'mongoose';
import RealmModel from './realm.js';

const AccountSchema = new mongoose.Schema<CollectionTypes.Account>({
  firstname: {
    type: String,
    trim: true,
    required: true
  },
  lastname: {
    type: String,
    trim: true,
    required: true
  },
  email: {
    type: String,
    trim: true,
    required: true
  },
  password: {
    type: String,
    trim: true,
    required: true
  },
  createdDate: Date
});

// lowercase email
// hash user password before saving into database
AccountSchema.pre('save', function () {
  if (!this.createdDate) {
    this.createdDate = new Date();
  }
  this.email = this.email.toLowerCase();
  if (this.isModified('password')) {
    this.password = bcrypt.hashSync(this.password, 10);
  }
});

AccountSchema.post('save', function (account) {
  const name = `${account.firstname} ${account.lastname}`;
  RealmModel.updateMany(
    {
      members: {
        $elemMatch: { email: account.email }
      }
    },
    {
      $set: {
        'members.$.registered': true,
        'members.$.name': name
      }
    }
    // the save does not wait for it, as before
  ).catch((error) => console.error(error));
});

export default mongoose.model<CollectionTypes.Account>(
  'Account',
  AccountSchema
);
