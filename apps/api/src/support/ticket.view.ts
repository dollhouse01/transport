import type { Ticket } from '../../contract/interride-api.js';
import { iso } from '../common/time.js';
import type { tickets } from '../db/schema.js';

export type TicketRow = typeof tickets.$inferSelect;

export const ticketView = (t: TicketRow): Ticket => ({
  id: t.id,
  reference: `T-${1000 + t.number}`,
  category: t.category,
  priority: t.priority,
  status: t.status,
  subject: t.subject,
  description: t.description,
  bookingId: t.bookingId,
  tripId: t.tripId,
  evidenceFileIds: t.evidenceFileIds,
  resolution: t.resolution,
  createdAt: iso(t.createdAt),
  updatedAt: iso(t.updatedAt),
});
