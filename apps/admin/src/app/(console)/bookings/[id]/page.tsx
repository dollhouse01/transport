import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { completeDispute, refundDispute } from "@/app/actions";
import { ConfirmAction } from "@/components/forms";
import { Stages } from "@/components/journey";
import { AmountField, RefundButton } from "@/components/refund";
import { Facts, PageHead, Section, Status, Table, Timeline, Two } from "@/components/ui";
import { formatDateTime, formatNaira } from "@/lib/format";
import { bookingStages } from "@/lib/journey";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Booking" };

export default async function BookingPage({ params }: { params: Promise<{ id: string }> }) {
  const { api, can } = await requireSession();
  const b = await api.booking((await params).id);
  if (!b) notFound();
  const timeline = await api.bookingTimeline(b.id);
  const undecided = b.status === "disputed" || b.status === "no_show";
  const refundable = b.totalKobo - b.refundedKobo;
  const settled = b.settlement?.status === "paid" || b.settlement?.status === "processing";
  return (
    <>
      <PageHead title={b.reference} intro={`${b.route}, ${formatDateTime(b.departureAt)}`} back={{ href: "/bookings", label: "Bookings" }}
        actions={undecided && can("support.write") && (
          <>
            <ConfirmAction action={completeDispute} values={{ id: b.id }} button="Pay the driver" title="Decide for the driver?"
              body="The booking counts as completed and the driver's payout becomes ready." reason="Why? This is kept with the booking." confirm="Pay the driver" />
            <ConfirmAction action={refundDispute} values={{ id: b.id }} button="Refund the passenger" tone="danger" title="Refund the passenger?"
              body="The driver gets what is left of the fare after the refund. This can't be undone." reason="Why? This is kept with the booking." confirm="Send refund">
              <AmountField maxKobo={refundable} />
            </ConfirmAction>
          </>
        )} />
      {undecided && <p className="notice">{b.status === "disputed" ? "The passenger disputes this journey." : "The driver marked this passenger as a no-show."} The driver&apos;s payout is on hold until support decides.</p>}
      <section className="card tracker"><Stages stages={bookingStages(b)} /></section>
      <div className="split">
        <div className="stack">
          <Section title="Booking">
            <Facts rows={[
              ["Status", <Status key="s" value={b.status} />],
              ["Passenger", <Link key="p" href={`/users/${b.passenger.id}`}>{b.passenger.legalName}</Link>],
              ["Driver", <Link key="d" href={`/users/${b.driver.id}`}>{b.driver.legalName}</Link>],
              ["Trip", <Link key="t" href={`/trips/${b.tripId}`}>{b.route}</Link>],
              ["Agreed fare", b.negotiationId ? <Link key="n" href={`/negotiations/${b.negotiationId}`}>Negotiated, see offers</Link> : "Booked at the listed fare"],
              ["Pay before", b.payBefore && formatDateTime(b.payBefore)],
              ...(b.cancelReason ? [["Cancelled because", b.cancelReason] as [string, string]] : []),
            ]} />
          </Section>
          <Section title="Payments">
            <Table rows={b.payments} empty="The passenger has not tried to pay yet." columns={[
              { head: "Reference", cell: (p) => <Two title={can("payments.read") ? <Link href={`/payments/${p.id}`}>{p.reference}</Link> : p.reference} sub={formatDateTime(p.createdAt)} /> },
              { head: "Amount", num: true, cell: (p) => formatNaira(p.amountKobo) },
              { head: "Refunded", num: true, cell: (p) => (p.refundedKobo ? formatNaira(p.refundedKobo) : "–") },
              { head: "Status", cell: (p) => <Two title={<Status value={p.status} />} sub={p.failureReason} /> },
              { head: "", num: true, cell: (p) => can("payments.write") && p.status === "successful" && !undecided && !settled && (
                <div className="row-actions"><RefundButton id={p.id} name={b.reference} passenger={b.passenger.legalName} gateway={p.gateway} leftKobo={p.amountKobo - p.refundedKobo} /></div>
              ) },
            ]} />
          </Section>
          {b.refunds.length > 0 && (
            <Section title="Refunds">
              <Table rows={b.refunds} empty="" columns={[
                { head: "Asked for", cell: (r) => formatDateTime(r.createdAt) },
                { head: "Reason", cell: (r) => r.reason },
                { head: "Sent to", cell: (r) => (r.to === "wallet" ? "Wallet" : "Card or bank") },
                { head: "Amount", num: true, cell: (r) => formatNaira(r.amountKobo) },
                { head: "Status", cell: (r) => <Status value={r.status} /> },
              ]} />
            </Section>
          )}
          {b.tickets.length > 0 && (
            <Section title="Support tickets">
              <Table rows={b.tickets} empty="" columns={[
                { head: "Ticket", cell: (t) => <Two title={can("tickets.read") ? <Link href={`/support/${t.id}`}>{t.subject}</Link> : t.subject} sub={t.reference} /> },
                { head: "Status", cell: (t) => <Status value={t.status} /> },
              ]} />
            </Section>
          )}
        </div>
        <div className="stack">
          <Section title="Money">
            <table>
              <tbody>
                <tr><td>{b.seats} × {formatNaira(b.farePerSeatKobo)}</td><td className="num">{formatNaira(b.fareTotalKobo)}</td></tr>
                <tr><td>Booking fee</td><td className="num">{formatNaira(b.feeKobo)}</td></tr>
                <tr><td><strong>Total</strong></td><td className="num"><strong>{formatNaira(b.totalKobo)}</strong></td></tr>
                {b.fromWalletKobo > 0 && <tr><td>Paid from the wallet</td><td className="num">{formatNaira(b.fromWalletKobo)}</td></tr>}
                {b.refundedKobo > 0 && <tr><td>Refunded</td><td className="num">{formatNaira(-b.refundedKobo)}</td></tr>}
                {b.settlement && <tr><td><Two title="Driver's payout" sub={<Status value={b.settlement.status} />} /></td><td className="num">{formatNaira(b.settlement.amountKobo)}</td></tr>}
              </tbody>
            </table>
          </Section>
          <Section title="What happened"><Timeline entries={timeline} /></Section>
        </div>
      </div>
    </>
  );
}
