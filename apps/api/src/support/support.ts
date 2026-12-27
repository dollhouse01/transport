import { Body, Controller, Get, Injectable, Param, Post, Query } from '@nestjs/common';
import { and, desc, eq, or } from 'drizzle-orm';
import { z } from 'zod';
import type { CreateTicketRequest, Page, Ticket } from '../../contract/interride-api.js';
import { FilesService } from '../accounts/files.service.js';
import { Lifecycle } from '../bookings/lifecycle.js';
import { CurrentUser, type UserRow } from '../common/auth.js';
import { invalid, notFound } from '../common/errors.js';
import { RateLimit } from '../common/rate-limit.js';
import { limitOf, pageQuery, type Paging, shape, text, uuid, uuidParam, valid } from '../common/validation.js';
import { Db } from '../db/db.js';
import { bookings, tickets, trips } from '../db/schema.js';
import { ticketView } from './ticket.view.js';

@Injectable()
export class SupportService {
  constructor(
    private readonly db: Db,
    private readonly files: FilesService,
    private readonly lifecycle: Lifecycle,
  ) {}

  async create(user: UserRow, input: CreateTicketRequest): Promise<Ticket> {
    const q = this.db.orm;
    const evidence = Object.fromEntries((input.evidenceFileIds ?? []).map((f, i) => [`evidenceFileIds.${i}`, f]));
    await this.files.requireOwn(user.id, evidence, ['evidence']);
    let { tripId } = input;
    if (input.bookingId) {
      const [booking] = await q
        .select()
        .from(bookings)
        .where(and(eq(bookings.id, input.bookingId), or(eq(bookings.passengerId, user.id), eq(bookings.driverId, user.id))));
      if (!booking) throw invalid('bookingId', 'Choose one of your bookings');
      tripId = booking.tripId;
    } else if (tripId && !(await q.$count(trips, eq(trips.id, tripId)))) {
      throw invalid('tripId', 'Choose a trip');
    }
    return this.db.tx(async (tx) =>
      ticketView(
        await this.lifecycle.openTicket(tx, { ...input, tripId, userId: user.id, priority: input.category === 'incident' ? 'high' : 'normal' }),
      ),
    );
  }

  async list(user: UserRow, paging: Paging): Promise<Page<Ticket>> {
    const q = this.db.orm;
    const mine = eq(tickets.userId, user.id);
    const { limit, offset } = limitOf(paging);
    const rows = await q.select().from(tickets).where(mine).orderBy(desc(tickets.createdAt)).limit(limit).offset(offset);
    return { items: rows.map(ticketView), total: await q.$count(tickets, mine), ...paging };
  }

  async one(user: UserRow, id: string): Promise<Ticket> {
    const [row] = await this.db.orm.select().from(tickets).where(and(eq(tickets.id, id), eq(tickets.userId, user.id)));
    if (!row) throw notFound('Ticket');
    return ticketView(row);
  }
}

const createTicket = shape<CreateTicketRequest>()(
  z.object({
    category: z.enum(['complaint', 'payment', 'incident', 'other']),
    subject: text(150, 3),
    description: text(4000, 10),
    bookingId: uuid.optional(),
    tripId: uuid.optional(),
    evidenceFileIds: z.array(uuid).max(5).optional(),
  }),
);

@Controller('support/tickets')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Post()
  @RateLimit(10)
  create(@CurrentUser() user: UserRow, @Body(valid(createTicket)) body: CreateTicketRequest) {
    return this.support.create(user, body);
  }

  @Get()
  list(@CurrentUser() user: UserRow, @Query(valid(pageQuery)) paging: Paging) {
    return this.support.list(user, paging);
  }

  @Get(':id')
  one(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string) {
    return this.support.one(user, id);
  }
}
