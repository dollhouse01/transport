import type { AdminBookingDetail } from "@/lib/api/interride-api";

export interface Stage { name: string; at: string | null; state: "done" | "next" | "todo" | "stop" }

/** Where a booking is between agreeing a fare and the driver being paid. */
export function bookingStages(b: AdminBookingDetail): Stage[] {
  const reached = (status: string) => b.history.find((h) => h.status === status)?.createdAt ?? null;
  const steps: [name: string, at: string | null][] = [
    ["Agreed", b.createdAt], ["Paid", b.confirmedAt], ["Checked in", b.checkedInAt], ["On the road", reached("in_progress")], ["Arrived", b.completedAt], ["Driver paid", b.settlement?.paidAt ?? null],
  ];
  const ended = ({ cancelled: "Cancelled", expired: "Not paid in time", refund_pending: "Cancelled, refund pending", refunded: "Refunded", disputed: "In dispute", no_show: "No-show" } as Partial<Record<string, string>>)[b.status];
  const stages: Stage[] = [];
  let open = true;
  for (const [name, at] of steps) {
    if (at) stages.push({ name, at, state: "done" });
    else if (ended && open) {
      stages.push({ name: ended, at: b.cancelledAt ?? reached(b.status), state: "stop" });
      return stages;
    } else {
      stages.push({ name, at: null, state: open ? "next" : "todo" });
      open = false;
    }
  }
  return stages;
}
