import type { Metadata } from "next";
import Link from "next/link";
import { holdSettlement, releaseSettlement, releaseSettlements, resolveRefund, unholdSettlement, updateChargeback } from "@/app/actions";
import { ConfirmAction } from "@/components/forms";
import { DailyColumns } from "@/components/chart";
import { ExportLink, Figures, Filters, NoAccess, PageHead, Pager, PersonLink, Section, Status, Table, Tabs, Two } from "@/components/ui";
import type { AdminSettlement } from "@/lib/api/interride-api";
import { formatDate, formatDateTime, formatNaira, formatNumber, formatPercent, label } from "@/lib/format";
import { readList, readParam, readRange, type SearchParams } from "@/lib/query";
import { requireSession, type Session } from "@/lib/session";
import { CHARGEBACK_STATUSES, PAYMENT_STATUSES, REFUND_STATUSES, SETTLEMENT_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Payments" };

const TABS = [
  { id: "summary", label: "Summary" },
  { id: "transactions", label: "Transactions" },
  { id: "refunds", label: "Refunds" },
  { id: "chargebacks", label: "Chargebacks" },
  { id: "settlements", label: "Driver payouts" },
  { id: "reconciliation", label: "Reconciliation" },
];
interface TabProps { session: Session; searchParams: SearchParams }

export default async function PaymentsPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireSession();
  if (!session.can("payments.read")) return <NoAccess title="Payments" />;
  const wanted = await readParam(searchParams, "tab");
  const tab = TABS.find((t) => t.id === wanted)?.id ?? "summary";
  const View = { summary: Summary, chargebacks: Chargebacks, transactions: Transactions, refunds: Refunds, settlements: Settlements, reconciliation: Reconciliation }[tab]!;
  return (
    <>
      <PageHead title="Payments" />
      <div><Tabs path="/payments" tabs={TABS} current={tab} /></div>
      <View session={session} searchParams={searchParams} />
    </>
  );
}

const RangeForm = ({ tab, from, to }: { tab?: string; from: string; to: string }) => (
  <form className="filters" action="/payments">
    {tab && <input type="hidden" name="tab" value={tab} />}
    <label>From <input type="date" name="from" defaultValue={from} /></label>
    <label>To <input type="date" name="to" defaultValue={to} /></label>
    <button className="button plain">Apply</button>
  </form>
);

async function Summary({ session: { api }, searchParams }: TabProps) {
  const { from, to } = await readRange(searchParams);
  const s = await api.paymentsSummary(from, to);
  const days = (key: "collectedKobo" | "refundedKobo" | "paidOutKobo") => s.byDay.map((d) => ({ date: d.date, value: d[key] }));
  return (
    <div className="stack">
      <section className="card">
        <RangeForm from={from} to={to} />
        <Figures rows={[
          ["Collected", formatNaira(s.collectedKobo), "From cards and banks"], ["Refunded", formatNaira(s.refundedKobo)], ["Paid to drivers", formatNaira(s.paidOutKobo)], ["Booking fees", formatNaira(s.feesKobo), "Kept by InterRide"],
          ["Payments that worked", formatPercent(s.successPercent), `${formatNumber(s.successful)} of ${formatNumber(s.attempts)} tries`],
          ["Paid from wallets", formatNaira(s.walletBalanceSpentKobo + s.walletCreditSpentKobo), `${formatNaira(s.walletCreditSpentKobo)} of it was credit`], ["Wallet top-ups", formatNaira(s.topUpsKobo)],
        ]} />
      </section>
      <section className="card"><DailyColumns title="Collected a day" unit="naira" data={days("collectedKobo")} /></section>
      <div className="split">
        <section className="card"><DailyColumns title="Paid to drivers a day" unit="naira" data={days("paidOutKobo")} /></section>
        <Section title="Why payments failed">
          <Table rows={s.failureReasons.map((r) => ({ ...r, id: r.reason }))} empty="No payment failed in this time." columns={[{ head: "Reason", cell: (r) => r.reason }, { head: "Payments", num: true, cell: (r) => formatNumber(r.count) }]} />
        </Section>
      </div>
    </div>
  );
}

async function Chargebacks({ session: { api, can }, searchParams }: TabProps) {
  const query = await readList(searchParams, CHARGEBACK_STATUSES);
  const page = await api.chargebacks(query);
  return (
    <section className="card">
      <p className="intro lead">A customer asked their bank to take a payment back. Send your evidence in the gateway&apos;s dashboard before the deadline, then record it here.</p>
      <Filters path="/payments" q={query.q} status={query.status} statuses={CHARGEBACK_STATUSES} placeholder="Booking reference" keep={{ tab: "chargebacks" }} />
      <Table rows={page.items} empty="No chargebacks match these filters." columns={[
        { head: "Booking", cell: (c) => <Two title={<Link className="nowrap" href={`/bookings/${c.bookingId}`}>{c.bookingReference}</Link>} sub={formatDateTime(c.createdAt)} /> },
        { head: "Passenger", cell: (c) => <PersonLink person={c.passenger} /> },
        { head: "Reason given", cell: (c) => <Two title={c.reason ?? "–"} sub={c.note} /> },
        { head: "Amount", num: true, cell: (c) => <Link href={`/payments/${c.paymentId}`}>{formatNaira(c.amountKobo)}</Link> },
        { head: "Answer by", cell: (c) => (c.respondBy ? <span className="nowrap">{formatDateTime(c.respondBy)}</span> : "–") },
        { head: "Status", cell: (c) => <Status value={c.status} /> },
        { head: "", num: true, cell: (c) => can("payments.write") && (c.status === "needs_response" || c.status === "submitted") && (
          <div className="row-actions">
            {c.status === "needs_response" && <ConfirmAction action={updateChargeback} values={{ id: c.id, status: "submitted" }} button="Evidence sent" title="Record that the evidence was sent?" body="Do this after you have answered in the gateway's dashboard." reason="Note" optional confirm="Record" />}
            <ConfirmAction action={updateChargeback} values={{ id: c.id, status: "won" }} button="Won" title="Record that InterRide won?" body="The bank left the money with InterRide. This can't be changed later." reason="Note" optional confirm="Record as won" />
            <ConfirmAction action={updateChargeback} values={{ id: c.id, status: "lost" }} button="Lost" tone="danger" title="Record that InterRide lost?" body={`${formatNaira(c.amountKobo)} is taken out of the ledger. This can't be changed later.`} reason="Note" optional confirm="Record as lost" />
          </div>
        ) },
      ]} />
      <Pager page={page} path="/payments" noun="chargeback" values={{ ...query, tab: "chargebacks" }} />
    </section>
  );
}

async function Transactions({ session: { api }, searchParams }: TabProps) {
  const query = await readList(searchParams, PAYMENT_STATUSES);
  const page = await api.payments(query);
  return (
    <section className="card">
      <Filters path="/payments" q={query.q} status={query.status} statuses={PAYMENT_STATUSES} placeholder="Payment or booking reference, or name" keep={{ tab: "transactions" }} />
      <p className="export"><ExportLink list="payments" values={query} /></p>
      <Table rows={page.items} empty="No payments match these filters." columns={[
        { head: "Payment", cell: (p) => <Two title={<Link className="nowrap" href={`/payments/${p.id}`}>{p.reference}</Link>} sub={formatDateTime(p.createdAt)} /> },
        { head: "Booking", cell: (p) => <Link className="nowrap" href={`/bookings/${p.bookingId}`}>{p.bookingReference}</Link> },
        { head: "Passenger", cell: (p) => p.passenger.legalName },
        { head: "Gateway", cell: (p) => label(p.gateway) },
        { head: "Amount", num: true, cell: (p) => formatNaira(p.amountKobo) },
        { head: "Refunded", num: true, cell: (p) => (p.refundedKobo ? formatNaira(p.refundedKobo) : "–") },
        { head: "Status", cell: (p) => <Two title={<Status value={p.status} />} sub={p.failureReason} /> },
      ]} />
      <Pager page={page} path="/payments" noun="payment" values={{ ...query, tab: "transactions" }} />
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
      <p className="intro lead">Start a refund from its booking. &ldquo;Needs review&rdquo; means the gateway&apos;s answer was lost: check its dashboard before you choose.</p>
      <Filters path="/payments" q={query.q} status={query.status} statuses={REFUND_STATUSES} placeholder="Search refunds" keep={{ tab: "refunds" }} />
      <Table rows={page.items} empty="No refunds match these filters." columns={[
        { head: "Asked for", cell: (r) => <span className="nowrap">{formatDateTime(r.createdAt)}</span> },
        { head: "Booking", cell: (r) => { const p = payments.get(r.id); return p ? <Two title={<Link className="nowrap" href={`/bookings/${p.bookingId}`}>{p.bookingReference}</Link>} sub={p.reference} /> : "–"; } },
        { head: "Reason", cell: (r) => r.reason },
        { head: "Sent to", cell: (r) => (r.to === "wallet" ? "Wallet" : "Card or bank") },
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
  const page = await api.settlements({ ...query, pageSize: 50 });
  const write = can("payments.write");
  const releasable = page.items.filter((s) => s.status === "ready" || s.status === "failed");
  return (
    <section className="card">
      <Filters path="/payments" q={query.q} status={query.status} statuses={SETTLEMENT_STATUSES} placeholder="Booking reference or driver" keep={{ tab: "settlements" }} />
      <div className="export">
        {write && releasable.length > 1 && <ConfirmAction action={releaseSettlements} formId="release-many" values={{}} button="Release ticked" tone="primary" title="Release the ticked payouts?" body="The money goes to each driver's bank account. This can't be undone." confirm="Release payouts" />}
        <ExportLink list="settlements" values={query} />
      </div>
      <Table rows={page.items} empty="No payouts match these filters." columns={[
        ...(write && releasable.length > 1 ? [{ head: "Pay", cell: (s: AdminSettlement) => releasable.includes(s) && <input type="checkbox" name="ids" value={s.id} form="release-many" aria-label={`Release ${s.bookingReference}`} /> }] : []),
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

async function Reconciliation({ session: { api }, searchParams }: TabProps) {
  const { from, to } = await readRange(searchParams);
  const { page } = await readList(searchParams, []);
  const [totals, ledger] = await Promise.all([api.reconciliation(from, to), api.ledger({ from, to, page })]);
  return (
    <div className="stack">
      <section className="card">
        <RangeForm tab="reconciliation" from={from} to={to} />
        <Figures rows={[
          ["Payments in", formatNaira(totals.paymentsKobo)], ["Top-ups in", formatNaira(totals.topUpsKobo)], ["Refunds out", formatNaira(totals.refundsKobo)], ["Payouts out", formatNaira(totals.payoutsKobo)],
          ["Chargebacks lost", formatNaira(totals.chargebacksKobo)], ["Balance", formatNaira(totals.balanceKobo), "What came in less what went out"],
          ["Owed to wallets", formatNaira(totals.walletBalanceKobo), `Customers' own money today. Credit given: ${formatNaira(totals.walletCreditKobo)}`],
        ]} />
      </section>
      <Section title="Differences">
        {totals.walletDifferences.length > 0 && (
          <p className="notice bad"><strong>Wallets that do not add up:</strong> {totals.walletDifferences.map((w, i) => <span key={w.walletId}>{i > 0 && ", "}<Link href={`/wallets/${w.walletId}`}>holds {formatNaira(w.walletKobo)}, entries say {formatNaira(w.entriesKobo)}</Link></span>)}</p>
        )}
        {totals.differences.length === 0 ? <p>None. Every booking matches the ledger for these dates.</p> : (
          <Table rows={totals.differences.map((d) => ({ ...d, id: d.bookingId }))} empty="" columns={[
            { head: "Booking", cell: (d) => <Link href={`/bookings/${d.bookingId}`}>{d.bookingReference}</Link> },
            { head: "Ledger", num: true, cell: (d) => formatNaira(d.ledgerKobo) },
            { head: "Expected", num: true, cell: (d) => formatNaira(d.expectedKobo) },
            { head: "Difference", num: true, cell: (d) => <strong>{formatNaira(d.ledgerKobo - d.expectedKobo)}</strong> },
          ]} />
        )}
      </Section>
      <Section title="Ledger" aside={<ExportLink list="ledger" values={{ from, to }} />}>
        <Table rows={ledger.items} empty="Nothing moved between these dates." columns={[
          { head: "When", cell: (l) => <span className="nowrap">{formatDateTime(l.createdAt)}</span> },
          { head: "Type", cell: (l) => label(l.type) },
          { head: "Booking", cell: (l) => (l.bookingId ? <Link className="nowrap" href={`/bookings/${l.bookingId}`}>{l.bookingReference}</Link> : "–") },
          { head: "Reference", cell: (l) => l.reference },
          { head: "Amount", num: true, cell: (l) => formatNaira(l.amountKobo) },
        ]} />
        <Pager page={ledger} path="/payments" noun="entry" plural="entries" values={{ tab: "reconciliation", from, to }} />
      </Section>
    </div>
  );
}
