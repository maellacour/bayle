import { isStrongPassword } from '../password.js';

describe('isStrongPassword', () => {
  it('accepts 8+ characters with a lowercase, an uppercase and a digit', () => {
    expect(isStrongPassword('Passw0rd')).toBe(true);
    expect(isStrongPassword('Str0ng-pass phrase')).toBe(true);
  });

  it('rejects passwords missing a character class or too short', () => {
    expect(isStrongPassword('Pass0rd')).toBe(false); // 7 characters
    expect(isStrongPassword('passw0rd')).toBe(false); // no uppercase
    expect(isStrongPassword('PASSW0RD')).toBe(false); // no lowercase
    expect(isStrongPassword('Password')).toBe(false); // no digit
  });

  it('rejects non-string values', () => {
    expect(isStrongPassword(undefined)).toBe(false);
    expect(isStrongPassword({ $ne: '' })).toBe(false);
    expect(isStrongPassword(12345678)).toBe(false);
  });
});
