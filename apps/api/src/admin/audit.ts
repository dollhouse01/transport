import type { Actor } from '../common/auth.js';
import type { Queries } from '../db/db.js';
import { auditLog } from '../db/schema.js';

/** Every admin action that changes something, or opens a private document, leaves a line. */
export async function audit(
  q: Queries,
  actor: Actor | null,
  action: string,
  target: { type: string; id?: string },
  detail: Record<string, unknown> = {},
) {
  await q.insert(auditLog).values({
    adminId: actor?.admin.id,
    ip: actor?.ip,
    action,
    targetType: target.type,
    targetId: target.id,
    detail,
  });
}
