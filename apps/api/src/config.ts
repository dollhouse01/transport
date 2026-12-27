import { z } from 'zod';

const DEV_KEY = Buffer.alloc(32, 'interride-dev').toString('base64');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().default('postgres://interride:interride@localhost:5432/interride'),
  /** Signs access tokens. */
  JWT_SECRET: z.string().min(32).default('interride-development-secret-not-for-production'),
  /** 32 bytes in base64. Encrypts uploaded documents, identity numbers and bank account numbers. */
  DATA_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes in base64')
    .default(DEV_KEY),
  /** Six digits that work as everybody's sign-in code, for a test server on the internet. Codes are then never shown in a reply. */
  TEST_SIGN_IN_CODE: z.string().regex(/^\d{6}$/, 'must be six digits').optional(),
  UPLOAD_DIR: z.string().default('./uploads'),
  /** Comma-separated origins allowed to call the API from a browser. */
  CORS_ORIGINS: z.string().default('http://localhost:3000,http://localhost:8099'),
  /** Reverse proxies in front of the API, so rate limits see the caller's real address. */
  TRUST_PROXY: z.coerce.number().default(0),
  /** Shared with the console's and the website's servers, which then pass on their visitors' addresses. */
  WEB_SERVER_KEY: z.string().min(32).optional(),
  /** This API's own public address; the sandbox checkout page lives there. */
  PUBLIC_URL: z.string().default('http://localhost:4000'),
  PAYMENT_GATEWAY: z.enum(['sandbox', 'paystack']).default('sandbox'),
  PAYMENT_RETURN_URL: z.string().default('ride2geda://payment'),
  /** The same for a checkout started on the website. */
  WEB_PAYMENT_RETURN_URL: z.string().default('http://localhost:3000/payment'),
  PAYSTACK_SECRET_KEY: z.string().optional(),
  /** whsec_… from the Paystack dashboard; two, comma-separated, while rotating. */
  PAYSTACK_WEBHOOK_SECRETS: z.string().optional(),
  PAYSTACK_BASE_URL: z.string().default('https://api.paystack.co'),
  /** Paystack needs an email. Passengers without one get <id>@<this domain>. */
  PAYMENT_EMAIL_DOMAIN: z.string().default('passengers.ride2geda.invalid'),
  /** `console` prints text messages. No real provider is connected yet. */
  SMS_PROVIDER: z.enum(['console']).default('console'),
  /** Lets the console SMS provider run in production mode, for a private pilot only. */
  ALLOW_CONSOLE_SMS: z.stringbool().default(false),
  /** Who checks NINs, licences and faces. `test` makes answers up; `none` always says "unavailable". */
  IDENTITY_PROVIDER: z.enum(['test', 'none']).optional(),
  /** Who tells a live face from a photo of one. `own` is our own check, on this server; `none` leaves it to an admin. */
  LIVENESS_PROVIDER: z.enum(['own', 'test', 'none']).optional(),
  TERMS_VERSION: z.string().default('2026-12-draft'),
  /** Off only for automated tests, which all call from one address. */
  RATE_LIMITS_ENABLED: z.stringbool().default(true),
  JOBS_ENABLED: z.stringbool().default(true),
});

export type Config = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // An empty line in .env means "not set".
  const config = envSchema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== '')));
  if (config.PAYMENT_GATEWAY === 'paystack' && !config.PAYSTACK_SECRET_KEY) {
    throw new Error('PAYMENT_GATEWAY=paystack needs PAYSTACK_SECRET_KEY');
  }
  if (config.NODE_ENV === 'production') {
    const missing = ['JWT_SECRET', 'DATA_ENCRYPTION_KEY', 'DATABASE_URL', 'PUBLIC_URL'].filter((k) => !env[k]);
    if (missing.length) throw new Error(`Set ${missing.join(', ')} in production`);
    if (config.PAYMENT_GATEWAY === 'sandbox') throw new Error('The sandbox gateway takes no real money; use paystack in production');
    if (config.TEST_SIGN_IN_CODE) throw new Error('One sign-in code for everybody is for test servers only; unset TEST_SIGN_IN_CODE');
    if (config.IDENTITY_PROVIDER === 'test') throw new Error('The test identity provider makes its answers up; use none until a real one is connected');
    if (config.LIVENESS_PROVIDER === 'test') throw new Error('The test liveness provider passes everybody; use own');
    if (config.SMS_PROVIDER === 'console' && !config.ALLOW_CONSOLE_SMS) {
      throw new Error('No SMS provider is connected, so nobody could receive a sign-up code');
    }
  }
  return config;
}

export const config = loadConfig();
