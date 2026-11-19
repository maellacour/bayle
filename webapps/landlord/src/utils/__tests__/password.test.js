const fs = require('fs');
const path = require('path');
const { PASSWORD_PATTERN, passwordSchema } = require('../password');

const t = (key) => key;

describe('passwordSchema', () => {
  it('accepts a password matching the policy', async () => {
    await expect(passwordSchema(t).validate('Passw0rd')).resolves.toBe(
      'Passw0rd'
    );
  });

  it('rejects a weak password with the policy message', async () => {
    await expect(passwordSchema(t).validate('password1')).rejects.toThrow(
      'Use at least 8 characters, with an uppercase letter, a lowercase letter and a digit'
    );
  });

  // the authenticator enforces the same rule server side: a drift would let
  // the form accept passwords the server rejects (or the reverse)
  it('matches the authenticator password policy', () => {
    const serverPolicy = fs.readFileSync(
      path.join(
        __dirname,
        '../../../../../services/authenticator/src/password.js'
      ),
      'utf8'
    );
    expect(serverPolicy).toContain(
      `PASSWORD_PATTERN = /${PASSWORD_PATTERN.source}/;`
    );
  });
});
