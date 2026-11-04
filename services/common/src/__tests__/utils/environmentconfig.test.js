/* eslint-env node, mocha */
// Test the compiled output (the source is TypeScript with no Jest transform
// configured).
const { default: EnvironmentConfig } = await import(
  '../../../dist/utils/environmentconfig.js'
);

describe('environment configuration obfuscation', () => {
  const config = new EnvironmentConfig({
    ACCESS_TOKEN_SECRET: 'super-secret',
    CIPHER_KEY: 'cipher-key',
    SMTP: { server: 'smtp.org.com', password: 'smtp-password' },
    MONGO_URL: 'mongodb://user:pass@mongo/db',
    PORT: 1234
  });

  it('returns the real values to the services', () => {
    expect(config.getValues().ACCESS_TOKEN_SECRET).toEqual('super-secret');
    expect(config.getValues().SMTP.password).toEqual('smtp-password');
  });

  // the obfuscated view is what reaches the logs: secrets must never leak
  it('masks secrets and url credentials in the obfuscated view', () => {
    const obfuscated = config.getObfuscatedValues();

    expect(obfuscated.ACCESS_TOKEN_SECRET).toEqual('****');
    expect(obfuscated.CIPHER_KEY).toEqual('****');
    expect(obfuscated.SMTP.password).toEqual('****');
    expect(obfuscated.SMTP.server).toEqual('smtp.org.com');
    expect(obfuscated.MONGO_URL).toEqual('mongodb://****:****@mongo/db');
    expect(obfuscated.PORT).toEqual(1234);
  });
});
