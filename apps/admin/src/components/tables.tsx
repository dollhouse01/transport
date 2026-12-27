import Link from "next/link";
import { decideRiskFlag, hideReview, showReview } from "@/app/actions";
import { ConfirmAction } from "@/components/forms";
import { PersonLink, Status, Table, Two } from "@/components/ui";
import type {
  AdminBooking, AdminNegotiation, AdminReview, AdminSettlement, AdminTicket, AdminTrip, AuditEntry, ChangeEntry, RiskFlag, WalletEntry,
} from "@/lib/api/interride-api";
import { describeChange, describeDetail, targetHref } from "@/lib/audit";
import { formatDate, formatDateTime, formatNaira, label } from "@/lib/format";

export const BookingTable = ({ rows, empty = "No bookings yet." }: { rows: AdminBooking[]; empty?: string }) => (
  <Table rows={rows} empty={empty} columns={[
    { head: "Booking", cell: (b) => <Two title={<Link className="nowrap" href={`/bookings/${b.id}`}>{b.reference}</Link>} sub={formatDateTime(b.createdAt)} /> },
    { head: "Trip", cell: (b) => <Two title={b.route} sub={`Leaves ${formatDateTime(b.departureAt)}`} /> },
    { head: "Passenger", cell: (b) => b.passenger.legalName },
    { head: "Driver", cell: (b) => b.driver.legalName },
    { head: "Seats", num: true, cell: (b) => b.seats },
    { head: "Total", num: true, cell: (b) => formatNaira(b.totalKobo) },
    { head: "Status", cell: (b) => <Status value={b.status} /> },
  ]} />
);

export const TripTable = ({ rows, empty = "No trips yet." }: { rows: AdminTrip[]; empty?: string }) => (
  <Table rows={rows} empty={empty} columns={[
    { head: "Trip", cell: (t) => <Two title={<Link href={`/trips/${t.id}`}>{t.origin.name} to {t.destination.name}</Link>} sub={t.scope === "local" ? `${formatDateTime(t.departureAt)}, short ride` : formatDateTime(t.departureAt)} /> },
    { head: "Driver", cell: (t) => <Two title={t.driver.legalName} sub={`${t.vehicle.make} ${t.vehicle.model}, ${t.vehicle.plateNumber}`} /> },
    { head: "Seats taken", num: true, cell: (t) => `${t.seatsTotal - t.seatsAvailable} of ${t.seatsTotal}` },
    { head: "Listed fare", num: true, cell: (t) => formatNaira(t.farePerSeatKobo) },
    { head: "Status", cell: (t) => <Status value={t.status} /> },
  ]} />
);

export const NegotiationTable = ({ rows, empty = "No negotiations yet." }: { rows: AdminNegotiation[]; empty?: string }) => (
  <Table rows={rows} empty={empty} columns={[
    { head: "Trip", cell: (n) => <Two title={<Link href={`/negotiations/${n.id}`}>{n.route}</Link>} sub={`Started ${formatDateTime(n.createdAt)}`} /> },
    { head: "Passenger", cell: (n) => n.passenger.legalName },
    { head: "Driver", cell: (n) => n.driver.legalName },
    { head: "Listed", num: true, cell: (n) => formatNaira(n.listedFarePerSeatKobo) },
    { head: "Latest offer", num: true, cell: (n) => formatNaira(n.currentAmountPerSeatKobo) },
    { head: "Counters", num: true, cell: (n) => n.countersUsed },
    { head: "Status", cell: (n) => <Status value={n.status} /> },
  ]} />
);

export const TicketTable = ({ rows, empty = "No tickets." }: { rows: AdminTicket[]; empty?: string }) => (
  <Table rows={rows} empty={empty} columns={[
    { head: "Ticket", cell: (t) => <Two title={<Link href={`/support/${t.id}`}>{t.subject}</Link>} sub={`${t.reference}, ${formatDateTime(t.createdAt)}`} /> },
    { head: "Type", cell: (t) => (t.category === "sos" ? <Status value="sos" /> : label(t.category)) },
    { head: "Priority", cell: (t) => (t.priority === "normal" ? "Normal" : <Status value={t.priority} />) },
    { head: "Reported by", cell: (t) => t.user?.legalName ?? "–" },
    { head: "Assigned to", cell: (t) => t.assignedTo?.name ?? "Nobody" },
    { head: "Status", cell: (t) => <Status value={t.status} /> },
  ]} />
);

export const SettlementTable = ({ rows, empty = "No payouts yet." }: { rows: AdminSettlement[]; empty?: string }) => (
  <Table rows={rows} empty={empty} columns={[
    { head: "Booking", cell: (s) => <Link className="nowrap" href={`/bookings/${s.bookingId}`}>{s.bookingReference}</Link> },
    { head: "Amount", num: true, cell: (s) => formatNaira(s.amountKobo) },
    { head: "Status", cell: (s) => <Two title={<Status value={s.status} />} sub={s.failureReason ?? s.note ?? s.gatewayReference} /> },
    { head: "Paid", cell: (s) => (s.paidAt ? <span className="nowrap">{formatDate(s.paidAt)}</span> : "–") },
  ]} />
);

export const EntryTable = ({ rows, empty = "Nothing has moved in this wallet." }: { rows: WalletEntry[]; empty?: string }) => (
  <Table rows={rows} empty={empty} columns={[
    { head: "When", cell: (e) => <span className="nowrap">{formatDateTime(e.createdAt)}</span> },
    { head: "What", cell: (e) => <Two title={label(e.type)} sub={e.note} /> },
    { head: "From", cell: (e) => (e.bucket === "credit" ? "Credit" : "Balance") },
    { head: "Booking", cell: (e) => (e.bookingId ? <Link href={`/bookings/${e.bookingId}`}>Open</Link> : "–") },
    { head: "Expires", cell: (e) => (e.expiresOn ? <span className="nowrap">{formatDate(e.expiresOn)}</span> : "–") },
    { head: "Amount", num: true, cell: (e) => `${e.amountKobo > 0 ? "+" : ""}${formatNaira(e.amountKobo)}` },
    { head: "Left after", num: true, cell: (e) => formatNaira(e.balanceAfterKobo) },
  ]} />
);

export const ReviewTable = ({ rows, write, empty = "No reviews." }: { rows: AdminReview[]; write: boolean; empty?: string }) => (
  <Table rows={rows} empty={empty} columns={[
    { head: "Rating", cell: (r) => <span className="nowrap" role="img" aria-label={`${r.rating} of 5`}>{"★".repeat(r.rating)}<span className="muted">{"★".repeat(5 - r.rating)}</span></span> },
    { head: "Review", cell: (r) => <Two title={r.comment ?? <span className="muted">No comment</span>} sub={<>{formatDateTime(r.createdAt)}, <Link href={`/bookings/${r.bookingId}`}>booking</Link></>} /> },
    { head: "Written by", cell: (r) => <PersonLink person={r.reviewer} /> },
    { head: "About", cell: (r) => <PersonLink person={r.reviewee} /> },
    { head: "Shown", cell: (r) => <Two title={<Status value={r.hidden ? "hidden" : "visible"} />} sub={r.hiddenReason} /> },
    { head: "", num: true, cell: (r) => write && (
      <div className="row-actions">
        {r.hidden
          ? <ConfirmAction action={showReview} values={{ id: r.id }} button="Show" title="Show this review again?" body="It appears in the app and counts in the rating." confirm="Show review" />
          : <ConfirmAction action={hideReview} values={{ id: r.id }} button="Hide" tone="danger" title="Hide this review?" body="It leaves the app and the rating. Hide only what breaks the rules, such as abuse or a phone number, not a low rating." reason="Reason" confirm="Hide review" />}
      </div>
    ) },
  ]} />
);

export const RiskTable = ({ rows, write = false, empty = "No flags." }: { rows: RiskFlag[]; write?: boolean; empty?: string }) => (
  <Table rows={rows} empty={empty} columns={[
    { head: "Account", cell: (r) => <PersonLink person={r.user} /> },
    { head: "Why", cell: (r) => <Two title={label(r.kind)} sub={r.detail} /> },
    { head: "Severity", cell: (r) => <Status value={r.severity} /> },
    { head: "Raised", cell: (r) => <span className="nowrap">{formatDateTime(r.createdAt)}</span> },
    { head: "Outcome", cell: (r) => <Two title={r.status === "confirmed" ? <Status value="failed" text="Confirmed" /> : <Status value={r.status} />} sub={r.decidedBy && `${r.decidedBy.name}: ${r.decisionNote}`} /> },
    { head: "", num: true, cell: (r) => write && r.status === "open" && (
      <div className="row-actions">
        <ConfirmAction action={decideRiskFlag} values={{ id: r.id, status: "cleared" }} button="Clear" title="Clear this flag?" body="Nothing was wrong. The account is not touched." reason="What did you find?" confirm="Clear flag" />
        <ConfirmAction action={decideRiskFlag} values={{ id: r.id, status: "confirmed" }} button="Confirm" tone="danger" title="Confirm this risk?" body="This only records your finding. To stop the account, suspend it on its own page." reason="What did you find?" confirm="Confirm risk" />
      </div>
    ) },
  ]} />
);

export const AuditTable = ({ rows, empty = "Nothing recorded yet." }: { rows: AuditEntry[]; empty?: string }) => (
  <Table rows={rows} empty={empty} columns={[
    { head: "When", cell: (e) => <span className="nowrap">{formatDateTime(e.createdAt)}</span> },
    { head: "Who", cell: (e) => <Two title={e.admin?.name ?? "System"} sub={e.ip} /> },
    { head: "Action", cell: (e) => label(e.action.replaceAll(".", " ")) },
    { head: "Record", cell: ({ targetType, targetId, detail }) => {
      const name = ([detail.name, detail.reference, detail.plate, detail.booking].find((v) => typeof v === "string") as string | undefined) ?? label(targetType);
      const href = targetHref(targetType, targetId);
      return href ? <Link href={href}>{name}</Link> : name;
    } },
    { head: "Detail", cell: (e) => describeDetail(e.detail) || "–" },
  ]} />
);

export const ChangeTable = ({ rows, empty = "Nothing has changed." }: { rows: ChangeEntry[]; empty?: string }) => (
  <Table rows={rows} empty={empty} columns={[
    { head: "When", cell: (c) => <span className="nowrap">{formatDateTime(c.createdAt)}</span> },
    { head: "Record", cell: (c) => { const href = targetHref(c.recordType, c.recordId); return href ? <Link href={href}>{label(c.recordType)}</Link> : label(c.recordType); } },
    { head: "Changed by", cell: (c) => <Two title={c.actor.name} sub={{ admin: "Administrator", user: "App user", system: "Automatic" }[c.actor.type]} /> },
    { head: "What changed", cell: (c) => (c.kind === "updated" ? <ul className="changes">{c.changes.map((x) => <li key={x.field}>{describeChange(x)}</li>)}</ul> : label(c.kind)) },
  ]} />
);
