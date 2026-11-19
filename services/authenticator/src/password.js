// The password policy enforced on sign up and password reset: at least 8
// characters with a lowercase letter, an uppercase letter and a digit. The
// landlord webapp mirrors it for its forms (webapps/landlord/src/utils/
// password.js); keep both rules in sync.
export const PASSWORD_PATTERN = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/;

export function isStrongPassword(password) {
  return typeof password === 'string' && PASSWORD_PATTERN.test(password);
}
