import * as Yup from 'yup';

// The password policy the authenticator enforces on sign up and password
// reset (services/authenticator/src/password.js): at least 8 characters with a
// lowercase letter, an uppercase letter and a digit. The webapp cannot import
// the service code, so keep both rules in sync.
export const PASSWORD_PATTERN = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/;

export function passwordSchema(t) {
  return Yup.string()
    .required()
    .matches(
      PASSWORD_PATTERN,
      t(
        'Use at least 8 characters, with an uppercase letter, a lowercase letter and a digit'
      )
    );
}
