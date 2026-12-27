import type { Metadata } from "next";
import Link from "next/link";
import { holdSettlement, releaseSettlement, resolveRefund, unholdSettlement } from "@/app/actions";
import { ConfirmAction } from "@/components/forms";
import { Figures, Filters, NoAccess, PageHead, Pager, Section, Status, Table, Tabs, Two } from "@/components/ui";
import { formatDate, formatDateTime, formatNaira, label, lastDays } from "@/lib/format";
import { readList, readParam, type SearchParams } from "@/lib/query";
import { requireSession, type Session } from "@/lib/session";
import { PAYMENT_STATUSES, REFUND_STATUSES, SETTLEMENT_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Payments" };

const TABS = [
  { id: "transactions", label: "Transactions" },
  { id: "refunds", label: "Refunds" },
  { id: "settlements", label: "Driver payouts" },
  { id: "reconciliation", label: "Reconciliation" },
];
interface TabProps { session: Session; searchParams: SearchParams }

export default async function PaymentsPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireSession();
  if (!session.can("payments.read")) return <NoAccess title="Payments" />;
  const wanted = await readParam(searchParams, "tab");
  const tab = TABS.find((t) => t.id === wanted)?.id ?? "transactions";
  const View = { transactions: Transactions, refunds: Refunds, settlements: Settlements, reconciliation: Reconciliation }[tab]!;
  return (
    <>
      <PageHead title="Payments" />
      <div><Tabs path="/payments" tabs={TABS} current={tab} /></div>
      <View session={session} searchParams={searchParams} />
    </>
  );
}

async function Transactions({ session: { api }, searchParams }: TabProps) {
  const query = await readList(searchParams, PAYMENT_STATUSES);
  const page = await api.payments(query);
  return (
    <section className="card">
      <Filters path="/payments" q={query.q} status={query.status} statuses={PAYMENT_STATUSES} placeholder="Payment or booking reference, or name" />
      <Table rows={page.items} empty="No payments match these filters." columns={[
        { head: "Payment", cell: (p) => <Two title={p.reference} sub={formatDateTime(p.createdAt)} /> },
        { head: "Booking", cell: (p) => <Link className="nowrap" href={`/bookings/${p.bookingId}`}>{p.bookingReference}</Link> },
        { head: "Passenger", cell: (p) => p.passenger.legalName },
        { head: "Gateway", cell: (p) => label(p.gateway) },
        { head: "Amount", num: true, cell: (p) => formatNaira(p.amountKobo) },
        { head: "Refunded", num: true, cell: (p) => (p.refundedKobo ? formatNaira(p.refundedKobo) : "–") },
        { head: "Status", cell: (p) => <Two title={<Status value={p.status} />} sub={p.failureReason} /> },
      ]} />
      <Pager page={page} path="/payments" noun="payment" values={query} />
    </section>
  );
}

async function Refunds({ session: { api, can }, searchParams }: TabProps) {
  const query = await readList(searchParams, REFUND_STATUSES);
  const page = await api.refunds(query);
  // A refund names its payment only by id, so look the payments up for their booking.
  const payments = new Map(await Promise.all(page.items.map(async (r) => [r.id, await api.payment(r.paymentId)] as const)));
  return (
    <section className="card">
      <p className="intro">Start a refund from its booking. &ldquo;Needs review&rdquo; means the gateway&apos;s answer was lost: check its dashboard before you choose.</p>
      <br />
      <Filters path="/payments" q={query.q} status={query.status} statuses={REFUND_STATUSES} placeholder="Search refunds" keep={{ tab: "refunds" }} />
      <Table rows={page.items} empty="No refunds match these filters." columns={[
        { head: "Asked for", cell: (r) => <span className="nowrap">{formatDateTime(r.createdAt)}</span> },
        { head: "Booking", cell: (r) => { const p = payments.get(r.id); return p ? <Two title={<Link className="nowrap" href={`/bookings/${p.bookingId}`}>{p.bookingReference}</Link>} sub={p.reference} /> : "–"; } },
        { head: "Reason", cell: (r) => r.reason },
        { head: "Amount", num: true, cell: (r) => formatNaira(r.amountKobo) },
        { head: "Status", cell: (r) => <Status value={r.status} /> },
        { head: "", num: true, cell: (r) => can("payments.write") && r.status === "needs_review" && (
          <div className="row-actions">
            <ConfirmAction action={resolveRefund} values={{ id: r.id, outcome: "refunded" }} button="It went through" title="Mark as refunded?"
              body="Choose this only if the gateway's dashboard shows the refund." confirm="Mark as refunded" />
            <ConfirmAction action={resolveRefund} values={{ id: r.id, outcome: "retry" }} button="Send again" tone="danger" title="Send this refund again?"
              body="Choose this only if the gateway's dashboard shows no refund. Otherwise the passenger is paid twice." confirm="Send again" />
          </div>
        ) },
      ]} />
      <Pager page={page} path="/payments" noun="refund" values={{ ...query, tab: "refunds" }} />
    </section>
  );
}

async function Settlements({ session: { api, can }, searchParams }: TabProps) {
  const query = await readList(searchParams, SETTLEMENT_STATUSES);
  const page = await api.settlements(query);
  return (
    <section className="card">
      <Filters path="/payments" q={query.q} status={query.status} statuses={SETTLEMENT_STATUSES} placeholder="Booking reference or driver" keep={{ tab: "settlements" }} />
      <Table rows={page.items} empty="No payouts match these filters." columns={[
        { head: "Driver", cell: (s) => <Two title={<Link href={`/users/${s.driver.id}`}>{s.driver.legalName}</Link>} sub={s.bankAccount ? `${s.bankAccount.bankName} ${s.bankAccount.accountNumberMasked}` : "No bank account yet"} /> },
        { head: "Booking", cell: (s) => <Link className="nowrap" href={`/bookings/${s.bookingId}`}>{s.bookingReference}</Link> },
        { head: "Amount", num: true, cell: (s) => formatNaira(s.amountKobo) },
        { head: "Status", cell: (s) => <Two title={<Status value={s.status} />} sub={s.failureReason ?? s.note ?? s.gatewayReference} /> },
        { head: "Paid", cell: (s) => (s.paidAt ? <span className="nowrap">{formatDate(s.paidAt)}</span> : "–") },
        { head: "", num: true, cell: (s) => can("payments.write") && (
          <div className="row-actions">
            {(s.status === "ready" || s.status === "failed") && <ConfirmAction action={releaseSettlement} values={{ id: s.id }} button={s.status === "failed" ? "Try again" : "Release"} tone="primary" title={`Pay ${s.driver.legalName}?`}
              body={`${formatNaira(s.amountKobo)} will be sent to ${s.bankAccount ? `${s.bankAccount.bankName} ${s.bankAccount.accountNumberMasked}` : "the driver's bank account"}. This can't be undone.`} confirm="Release payout" />}
            {(s.status === "ready" || s.status === "pending") && <ConfirmAction action={holdSettlement} values={{ id: s.id }} button="Hold" title="Hold this payout?" body="It can't be released until the hold is lifted." reason="Reason" confirm="Hold payout" />}
            {s.status === "on_hold" && <ConfirmAction action={unholdSettlement} values={{ id: s.id }} button="Lift hold" title="Lift the hold?" body="The payout goes back to where it was. It is not sent yet." confirm="Lift hold" />}
          </div>
        ) },
      ]} />
      <Pager page={page} path="/payments" noun="payout" values={{ ...query, tab: "settlements" }} />
    </section>
  );
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

async function Reconciliation({ session: { api }, searchParams }: TabProps) {
  const preset = lastDays(30);
  const date = async (name: "from" | "to") => { const v = await readParam(searchParams, name); return v && DATE.test(v) && !Number.isNaN(Date.parse(v)) ? v : preset[name]; };
  let [from, to] = [await date("from"), await date("to")];
  if (from > to) [from, to] = [to, from];
  const { page } = await readList(searchParams, []);
  const [totals, ledger] = await Promise.all([api.reconciliation(from, to), api.ledger({ from, to, page })]);
  return (
    <div className="stack">
      <section className="card">
        <form className="filters" action="/payments">
          <input type="hidden" name="tab" value="reconciliation" />
          <label>From <input type="date" name="from" defaultValue={from} /></label>
          <label>To <input type="date" name="to" defaultValue={to} /></label>
          <button className="button plain">Apply</button>
        </form>
        <Figures rows={[["Payments in", formatNaira(totals.paymentsKobo)], ["Refunds out", formatNaira(totals.refundsKobo)], ["Payouts out", formatNaira(totals.payoutsKobo)], ["Balance", formatNaira(totals.balanceKobo), "Payments less refunds and payouts"]]} />
      </section>
      <Section title="Differences">
        {totals.differences.length === 0 ? <p>None. Every booking matches the ledger for these dates.</p> : (
          <Table rows={totals.differences.map((d) => ({ ...d, id: d.bookingId }))} empty="" columns={[
            { head: "Booking", cell: (d) => <Link href={`/bookings/${d.bookingId}`}>{d.bookingReference}</Link> },
            { head: "Ledger", num: true, cell: (d) => formatNaira(d.ledgerKobo) },
            { head: "Expected", num: true, cell: (d) => formatNaira(d.expectedKobo) },
            { head: "Difference", num: true, cell: (d) => <strong>{formatNaira(d.ledgerKobo - d.expectedKobo)}</strong> },
          ]} />
        )}
      </Section>
      <Section title="Ledger">
        <Table rows={ledger.items} empty="Nothing moved between these dates." columns={[
          { head: "When", cell: (l) => <span className="nowrap">{formatDateTime(l.createdAt)}</span> },
          { head: "Type", cell: (l) => label(l.type) },
          { head: "Booking", cell: (l) => <Link className="nowrap" href={`/bookings/${l.bookingId}`}>{l.bookingReference}</Link> },
          { head: "Reference", cell: (l) => l.reference },
          { head: "Amount", num: true, cell: (l) => formatNaira(l.amountKobo) },
        ]} />
        <Pager page={ledger} path="/payments" noun="entry" plural="entries" values={{ tab: "reconciliation", from, to }} />
      </Section>
    </div>
  );
}
