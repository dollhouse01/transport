import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { requestActor } from '../common/actor.js';
import { config } from '../config.js';
import { notFound } from '../common/errors.js';
import * as schema from './schema.js';

type Orm = NodePgDatabase<typeof schema>;
/** Either the database itself or a running transaction. */
export type Queries = Pick<Orm, 'select' | 'selectDistinctOn' | 'insert' | 'update' | 'delete' | 'execute' | '$count'>;

export interface Tx extends Queries {
  /** Runs only once the transaction is safely saved: socket events, text messages, gateway calls. */
  afterCommit(task: () => unknown): void;
}

export type TripRow = typeof schema.trips.$inferSelect;

@Injectable()
export class Db implements OnApplicationShutdown {
  readonly pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 15 });
  readonly orm: Orm = drizzle(this.pool, { schema, casing: 'snake_case' });

  async tx<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    const tasks: (() => unknown)[] = [];
    const actor = requestActor.getStore();
    const result = await this.orm.transaction(async (t) => {
      // The change log's triggers read this. Outside a transaction a change counts as the system's.
      if (actor?.id) {
        await t.execute(sql`select set_config('app.actor_type', ${actor.type!}, true), set_config('app.actor_id', ${actor.id}, true)`);
      }
      return work(Object.assign(t, { afterCommit: (task: () => unknown) => void tasks.push(task) }) as unknown as Tx);
    });
    for (const task of tasks) {
      Promise.resolve()
        .then(task)
        .catch((error) => console.error('After-commit task failed', error));
    }
    return result;
  }

  /**
   * The one lock behind seats and money. Every change to a trip, or to the negotiations, bookings,
   * payments, refunds and payouts under it, happens here, so none of them can race another.
   */
  withTrip<T>(tripId: string, work: (tx: Tx, trip: TripRow) => Promise<T>): Promise<T> {
    return this.tx(async (tx) => {
      const [trip] = await tx.select().from(schema.trips).where(eq(schema.trips.id, tripId)).for('update');
      if (!trip) throw notFound('Trip');
      return work(tx, trip);
    });
  }

  /** Runs on one server at a time; returns undefined when another one is busy with it. */
  async exclusively<T>(lock: number, work: () => Promise<T>): Promise<T | undefined> {
    const client = await this.pool.connect();
    try {
      const { rows } = await client.query('select pg_try_advisory_lock($1) as ok', [lock]);
      if (!rows[0].ok) return undefined;
      try {
        return await work();
      } finally {
        await client.query('select pg_advisory_unlock($1)', [lock]);
      }
    } finally {
      client.release();
    }
  }

  async ping() {
    await this.orm.execute(sql`select 1`);
  }

  async onApplicationShutdown() {
    await this.pool.end();
  }
}
