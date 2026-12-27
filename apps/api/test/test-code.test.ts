import assert from 'node:assert/strict';
import test from 'node:test';

process.env.TEST_SIGN_IN_CODE = '482913';
const { call, ok, refused, useApp } = await import('./harness.js');
useApp();

test('a test server takes one code from everybody and never shows it', async () => {
  const { body: config } = await call('GET', '/config');
  const person = { phone: '+2348030009911', password: 'a good password', legalName: 'Test Person', acceptedTermsVersion: config.termsVersion };
  const sent = await ok('POST', '/auth/register', undefined, person);
  assert.equal(sent.devCode, undefined);
  await refused('OTP_INVALID', 'POST', '/auth/verify-otp', undefined, { phone: person.phone, code: '482914' });
  const session = await ok('POST', '/auth/verify-otp', undefined, { phone: person.phone, code: '482913' });
  assert.ok(session.accessToken);
});

test('production refuses the shared code', async () => {
  const { loadConfig } = await import('../src/config.js');
  const production = {
    NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(32), DATA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    DATABASE_URL: 'postgres://db/x', PUBLIC_URL: 'https://api.example', PAYMENT_GATEWAY: 'paystack', PAYSTACK_SECRET_KEY: 'sk_test_x', ALLOW_CONSOLE_SMS: 'true',
  };
  loadConfig(production);
  assert.throws(() => loadConfig({ ...production, TEST_SIGN_IN_CODE: '482913' }), /test servers only/);
});
