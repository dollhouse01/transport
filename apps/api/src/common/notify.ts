import { Injectable, Logger } from '@nestjs/common';
import type { Notification, NotificationType } from '../../contract/interride-api.js';
import type { Tx } from '../db/db.js';
import { notifications } from '../db/schema.js';
import { Realtime } from '../realtime/realtime.js';
import { iso, isoOrNull } from './time.js';

export type NotificationRow = typeof notifications.$inferSelect;

export const notificationView = (row: NotificationRow): Notification => ({
  id: row.id,
  type: row.type,
  title: row.title,
  body: row.body,
  data: row.data,
  readAt: isoOrNull(row.readAt),
  createdAt: iso(row.createdAt),
});

@Injectable()
export class Notifier {
  constructor(private readonly realtime: Realtime) {}

  /**
   * Saves the notification with the change it reports, then sends it to open apps.
   * Firebase push belongs in the same after-commit step, using the `devices` table.
   */
  async notify(tx: Tx, userId: string, type: NotificationType, title: string, body: string, data: Notification['data'] = {}) {
    const [row] = await tx.insert(notifications).values({ userId, type, title, body, data }).returning();
    tx.afterCommit(() => this.realtime.send([userId], 'notification.created', notificationView(row!)));
  }
}

/** Text messages. Only a development stand-in so far: a real provider plugs in here. */
@Injectable()
export class Sms {
  private readonly log = new Logger('SMS');

  async send(phone: string, message: string) {
    this.log.log(`to ${phone}: ${message}`);
  }
}

export const naira = (kobo: number) => `₦${(kobo / 100).toLocaleString('en-NG')}`;
