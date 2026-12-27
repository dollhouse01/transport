// The first admin: npm run admin:create -- "Ada Obi" ada@example.com   (password from ADMIN_PASSWORD)
import { z } from 'zod';
import { hashPassword } from '../common/crypto.js';
import { email } from '../common/validation.js';
import { Db } from './db.js';
import { admins } from './schema.js';

const [name, address] = process.argv.slice(2);
const input = z
  .object({ name: z.string().min(2), email, password: z.string().min(12, 'Set ADMIN_PASSWORD, at least 12 characters') })
  .parse({ name, email: address, password: process.env.ADMIN_PASSWORD });

const db = new Db();
await db.orm
  .insert(admins)
  .values({ name: input.name, email: input.email, passwordHash: await hashPassword(input.password), role: 'super_admin' });
await db.pool.end();
console.log(`${input.email} can now sign in as super_admin`);
