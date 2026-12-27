import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { addNote, decideDriver, decideVehicle, reactivateUser, suspendUser } from "@/app/actions";
import { ActionForm, ConfirmAction } from "@/components/forms";
import { ReviewButtons } from "@/components/review";
import { AuditTable, BookingTable, ChangeTable, EntryTable, ReviewTable, RiskTable, SettlementTable, TicketTable, TripTable } from "@/components/tables";
import { Expiry, Facts, Figures, PageHead, Section, Status, Tabs } from "@/components/ui";
import type { AdminUserDetail } from "@/lib/api/interride-api";
import { formatDate, formatDateTime, formatNaira, formatNumber, label } from "@/lib/format";
import { readParam, type SearchParams } from "@/lib/query";
import { requireSession, type Session } from "@/lib/session";

export const metadata: Metadata = { title: "Account" };

interface TabProps { user: AdminUserDetail; session: Session }

export default async function UserPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const session = await requireSession();
  const { api, can } = session;
  const { id } = await params;
  const user = await api.user(id);
  if (!user) notFound();
  const applied = user.driverStatus !== "not_submitted";
  const tabs = [
    { id: "profile", label: "Profile", View: Profile, show: true },
    { id: "verification", label: "Verification", View: Verification, show: true },
    { id: "travel", label: "Travel", View: Travel, show: true },
    { id: "money", label: "Money", View: Money, show: can("payments.read") },
    { id: "care", label: "Support and reviews", View: Care, show: can("tickets.read") || can("reviews.read") },
    { id: "history", label: "History", View: History, show: can("audit") },
  ].filter((t) => t.show);
  const wanted = await readParam(searchParams, "tab");
  const tab = tabs.find((t) => t.id === wanted) ?? tabs[0]!;
  return (
    <>
      <PageHead
        title={user.legalName}
        intro={[user.phone, applied ? "driver" : "customer", `joined ${formatDate(user.createdAt)}`].join(", ")}
        back={applied ? { href: "/drivers", label: "Drivers" } : { href: "/customers", label: "Customers" }}
        actions={can("users.write") && (user.status === "active" ? (
          <ConfirmAction action={suspendUser} values={{ id }} button="Suspend account" tone="danger" title="Suspend this account?"
            body="They can't sign in, book or publish trips until the account is reinstated." reason="Reason" confirm="Suspend account" />
        ) : (
          <ConfirmAction action={reactivateUser} values={{ id }} button="Reinstate account" tone="primary" title="Reinstate this account?" body="They can sign in and book again." confirm="Reinstate account" />
        ))}
      />
      {user.status === "suspended" && <p className="notice bad"><strong>Account suspended.</strong> {user.statusReason}</p>}
      <div><Tabs path={`/users/${id}`} tabs={tabs} current={tab.id} /></div>
      <div className="stack"><tab.View user={user} session={session} /></div>
    </>
  );
}

async function Profile({ user, session: { api, can } }: TabProps) {
  const { counts, id } = user;
  const applied = user.driverStatus !== "not_submitted";
  const [notes, risk] = await Promise.all([api.notes(id), can("verification.read") ? api.riskFlags({ userId: id, status: "open" }) : null]);
  return (
    <>
      <section className="card">
        <Figures rows={[
          ["Bookings", formatNumber(counts.bookings), `${formatNumber(counts.completedBookings)} completed`],
          ...(applied ? [["Trips as driver", formatNumber(counts.trips), `${formatNumber(counts.completedTrips)} completed`], ["Rating", user.rating?.toFixed(1) ?? "–", "out of 5"]] as [string, string, string][] : []),
          ["Support tickets", formatNumber(counts.tickets)],
          ...(user.wallet ? [["Wallet", formatNaira(user.wallet.balanceKobo + user.wallet.creditKobo), `${formatNaira(user.wallet.creditKobo)} of it is InterRide credit`] as [string, string, string]] : []),
        ]} />
      </section>
      {risk && risk.total > 0 && <Section title="Open risk flags" aside={<Link href={`/risk?userId=${id}`}>All flags</Link>}><RiskTable rows={risk.items} /></Section>}
      <div className="split">
        <Section title="Account">
          <Facts rows={[
            ["Status", <Status key="s" value={user.status} />],
            ["Phone", `${user.phone}${user.phoneVerified ? " (verified)" : " (not verified)"}`],
            ["Email", user.email],
            ["Customer KYC", <Status key="k" value={user.kyc.status} />],
            ...(applied ? [["Driver verification", <Status key="d" value={user.driverStatus} />] as [string, ReactNode]] : []),
            ["Emergency contact", user.emergencyContact && [user.emergencyContact.name, user.emergencyContact.relationship?.toLowerCase(), user.emergencyContact.phone].filter(Boolean).join(", ")],
          ]} />
        </Section>
        <Section title="Staff notes">
          {notes.length ? <ul className="notes">{notes.map((n) => <li key={n.id}><p className="quote">{n.body}</p><small>{n.adminName}, {formatDateTime(n.createdAt)}</small></li>)}</ul> : <p className="muted">No notes yet. The person never sees them.</p>}
          {can("users.write") && (
            <ActionForm action={addNote} values={{ id }} submit="Add note" saved="Added." resetOnDone className="spaced">
              <label className="field"><span>New note</span><textarea name="body" rows={2} required maxLength={2000} /></label>
            </ActionForm>
          )}
        </Section>
      </div>
    </>
  );
}

function Verification({ user, session: { can } }: TabProps) {
  const { id, driver, kyc } = user;
  const applied = user.driverStatus !== "not_submitted";
  const papers = can("verification.read");
  const write = can("verification.write");
  const file = (fileId: string | null, name: string) => (fileId && papers ? <a href={`/files/${encodeURIComponent(fileId)}`} target="_blank" rel="noreferrer">{name}</a> : name);
  const desk = (kind: string) => papers && <Link className="button plain" href={`/kyc/${kind}_${id}`}>Open in the KYC desk</Link>;
  return (
    <>
      <Section title="Customer KYC" aside={kyc.status !== "not_submitted" && desk("customer")}>
        {kyc.status === "not_submitted" ? <p>This person has not sent identity papers as a customer.</p> : (
          <>
            {kyc.reason && <p className="notice">{kyc.reason}</p>}
            <Facts rows={[
              ["Status", <Status key="s" value={kyc.status} />], ["Date of birth", kyc.dateOfBirth && formatDate(kyc.dateOfBirth)], ["Identity document", kyc.identityType && `${label(kyc.identityType)} ${kyc.identityNumberMasked ?? ""}`],
              ["Address", kyc.address], ["Submitted", kyc.submittedAt && formatDateTime(kyc.submittedAt)], ["Last decision", kyc.reviewedAt && formatDateTime(kyc.reviewedAt)],
            ]} />
          </>
        )}
      </Section>
      {applied && (
        <Section title="Driver verification" aside={<div className="actions">{desk("driver")}{write && <ReviewButtons action={decideDriver} id={id} what="driver" status={driver.status} />}</div>}>
          {driver.reason && <p className="notice">{driver.reason}</p>}
          <Facts rows={[
            ["Status", <Status key="s" value={driver.status} />],
            ["Date of birth", driver.dateOfBirth && formatDate(driver.dateOfBirth)],
            ["Identity document", file(driver.identityFileId, `${label(driver.identityType ?? "none")} ${driver.identityNumberMasked ?? ""}`)],
            ["Driving licence", file(driver.licenceFileId, driver.licenceNumber ?? "Not given")],
            ["Licence valid", <Expiry key="e" date={driver.licenceExpiresOn} />],
            ["Selfie", file(driver.selfieFileId, "Photo")],
            ["Agreed to identity checks", driver.identityCheckConsentAt ? formatDateTime(driver.identityCheckConsentAt) : "No"],
            ["Submitted", driver.submittedAt && formatDateTime(driver.submittedAt)],
            ["Last decision", driver.reviewedAt && formatDateTime(driver.reviewedAt)],
          ]} />
        </Section>
      )}
      {user.vehicles.map((v) => (
        <div id={v.id} key={v.id}>
          <Section title={`Vehicle ${v.plateNumber}`} aside={write && <ReviewButtons action={decideVehicle} id={v.id} what="vehicle" status={v.status} />}>
            {v.reason && <p className="notice">{v.reason}</p>}
            <Facts rows={[
              ["Status", <Status key="s" value={v.status} />],
              ["Vehicle", `${v.make} ${v.model} ${v.year}, ${v.colour.toLowerCase()}`],
              ["Passenger seats", v.capacity],
              ...v.documents.map((d): [string, ReactNode] => [label(d.type), <span key={d.fileId}>{file(d.fileId, "Document")}{d.type !== "photo" && <><br /><Expiry date={d.expiresOn} /></>}</span>]),
            ]} />
          </Section>
        </div>
      ))}
    </>
  );
}

async function Travel({ user: { id, driverStatus }, session: { api } }: TabProps) {
  const [bookings, trips] = await Promise.all([api.bookings({ userId: id, pageSize: 20 }), driverStatus === "not_submitted" ? null : api.trips({ driverId: id, pageSize: 20 })]);
  return (
    <>
      {trips && <Section title="Trips as driver"><TripTable rows={trips.items} /></Section>}
      <Section title="Bookings" aside={bookings.total > bookings.items.length && <Link href={`/bookings?userId=${id}`}>All {formatNumber(bookings.total)}</Link>}><BookingTable rows={bookings.items} /></Section>
    </>
  );
}

async function Money({ user, session: { api } }: TabProps) {
  const { wallet, bankAccount, id } = user;
  const [entries, payouts] = await Promise.all([wallet ? api.walletEntries(wallet.id, { pageSize: 10 }) : null, user.driverStatus === "not_submitted" ? null : api.settlements({ driverId: id, pageSize: 20 })]);
  return (
    <>
      <Section title="Wallet" aside={wallet && <Link className="button plain" href={`/wallets/${wallet.id}`}>Open wallet</Link>}>
        {wallet ? <Figures rows={[["Balance", formatNaira(wallet.balanceKobo), "Their own money"], ["InterRide credit", formatNaira(wallet.creditKobo), "Given by InterRide"], ["Status", label(wallet.status)]]} /> : <p>They have no wallet yet. It is made when they first need one.</p>}
      </Section>
      {entries && entries.total > 0 && <Section title="Latest wallet entries"><EntryTable rows={entries.items} /></Section>}
      {payouts && (
        <Section title="Payouts as driver" aside={<span>{bankAccount ? `${bankAccount.bankName} ${bankAccount.accountNumberMasked}, ${bankAccount.accountName}` : "No bank account yet"}</span>}>
          <SettlementTable rows={payouts.items} />
        </Section>
      )}
    </>
  );
}

async function Care({ user: { id }, session: { api, can } }: TabProps) {
  const [tickets, reviews] = await Promise.all([can("tickets.read") ? api.tickets({ userId: id }) : null, can("reviews.read") ? api.reviews({ userId: id }) : null]);
  return (
    <>
      {tickets && <Section title="Complaints and reports"><TicketTable rows={tickets.items} /></Section>}
      {reviews && <Section title="Reviews given and received" aside={reviews.total > reviews.items.length && <Link href={`/reviews?userId=${id}`}>All reviews</Link>}><ReviewTable rows={reviews.items} write={can("support.write")} /></Section>}
    </>
  );
}

async function History({ user: { id }, session: { api } }: TabProps) {
  const [changes, audit] = await Promise.all([api.changes({ recordId: id }), api.audit({ targetId: id })]);
  return (
    <>
      <Section title="What changed" aside={changes.total > changes.items.length && <Link href={`/changes?recordId=${id}`}>All changes</Link>}><ChangeTable rows={changes.items} /></Section>
      <Section title="What administrators did" aside={audit.total > audit.items.length && <Link href={`/audit?targetId=${id}`}>All entries</Link>}><AuditTable rows={audit.items} /></Section>
    </>
  );
}
