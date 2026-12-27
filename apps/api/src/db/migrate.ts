import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Db } from './db.js';

const db = new Db();
await migrate(db.orm, { migrationsFolder: './migrations' });
await db.pool.end();
console.log('Database is up to date');
