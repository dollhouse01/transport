import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { RefundButton } from "@/components/refund";
import { Facts, NoAccess, PageHead, PersonLink, Section, Status, Table } from "@/components/ui";
import { formatDateTime, formatNaira, label } from "@/lib/format";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Payment" };

export default async function PaymentPage({ params }: { params: Promise<{ id: string }> }) {
  const { api, can } = await requireSession();
  if (!can("payments.read")) return <NoAccess title="Payment" />;
  const p = await api.payment((await params).id);
  if (!p) notFound();
  const [booking, ledger] = await Promise.all([api.booking(p.bookingId), api.ledger({ bookingId: p.bookingId, pageSize: 50 })]);
  // A dispute is decided on the booking, and a paid driver can't be refunded from here.
  const open = booking && booking.status !== "disputed" && booking.status !== "no_show" && booking.settlement?.status !== "paid" && booking.settlement?.status !== "processing";
  const left = p.amountKobo - p.refundedKobo;
  return (
    <>
      <PageHead title={p.reference} intro={`${formatNaira(p.amountKobo)} from ${p.passenger.legalName}`} back={{ href: "/payments?tab=transactions", label: "Payments" }}
        actions={can("payments.write") && open && p.status === "successful" && left > 0 && !p.waitingApproval && <RefundButton id={p.id} name={p.bookingReference} passenger={p.passenger.legalName} gateway={p.gateway} leftKobo={left} />} />
      {p.waitingApproval && <p className="notice">A refund of {formatNaira(p.waitingApproval.amountKobo)} asked for by {p.waitingApproval.requestedBy.name} is waiting for a second administrator. <Link href="/approvals">Open approvals</Link></p>}
      <div className="stack">
        <Section title="Payment">
          <Facts rows={[
            ["Status", <Status key="s" value={p.status} />], ["Booking", <Link key="b" href={`/bookings/${p.bookingId}`}>{p.bookingReference}</Link>], ["Passenger", <PersonLink key="p" person={p.passenger} />], ["Gateway", label(p.gateway)],
            ["Amount", formatNaira(p.amountKobo)], ["Refunded", formatNaira(p.refundedKobo)], ["Started", formatDateTime(p.createdAt)], ["Paid", p.paidAt && formatDateTime(p.paidAt)], ...(p.failureReason ? [["Why it failed", p.failureReason] as [string, string]] : []),
          ]} />
        </Section>
        <Section title="Refunds">
          <Table rows={p.refunds} empty="Nothing has been refunded." columns={[
            { head: "Asked for", cell: (r) => <span className="nowrap">{formatDateTime(r.createdAt)}</span> }, { head: "Reason", cell: (r) => r.reason }, { head: "Sent to", cell: (r) => (r.to === "wallet" ? "Wallet" : "Card or bank") },
            { head: "Amount", num: true, cell: (r) => formatNaira(r.amountKobo) }, { head: "Status", cell: (r) => <Status value={r.status} /> },
          ]} />
        </Section>
        <Section title="Ledger lines for this booking">
          <Table rows={ledger.items} empty="No money has moved for this booking." columns={[
            { head: "When", cell: (l) => <span className="nowrap">{formatDateTime(l.createdAt)}</span> }, { head: "Type", cell: (l) => label(l.type) }, { head: "Reference", cell: (l) => l.reference }, { head: "Amount", num: true, cell: (l) => formatNaira(l.amountKobo) },
          ]} />
        </Section>
      </div>
    </>
  );
}
