import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { decideDriver, decideVehicle, reactivateUser, suspendUser } from "@/app/actions";
import { ConfirmAction } from "@/components/forms";
import { ReviewButtons } from "@/components/review";
import { BookingTable, TicketTable, TripTable } from "@/components/tables";
import { Facts, PageHead, Section, Status } from "@/components/ui";
import { formatDate, formatDateTime, label } from "@/lib/format";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Account" };

/** A date with a warning once it has passed. */
function Expiry({ date }: { date: string | null }) {
  if (!date) return "No expiry";
  return date < new Date().toISOString().slice(0, 10) ? <strong>Expired {formatDate(date)}</strong> : `Until ${formatDate(date)}`;
}

export default async function UserPage({ params }: { params: Promise<{ id: string }> }) {
  const { api, can } = await requireSession();
  const { id } = await params;
  const user = await api.user(id);
  if (!user) notFound();
  const applied = user.driverStatus !== "not_submitted";
  const [bookings, trips, tickets] = await Promise.all([
    api.bookings({ userId: id, pageSize: 10 }),
    applied ? api.trips({ driverId: id, pageSize: 10 }) : null,
    can("tickets.read") ? api.tickets({ userId: id, pageSize: 10 }) : null,
  ]);
  const { driver, counts } = user;
  const papers = can("verification.read");
  const file = (fileId: string | null, name: string) => (fileId && papers ? <a href={`/files/${encodeURIComponent(fileId)}`} target="_blank" rel="noreferrer">{name}</a> : name);
  return (
    <>
      <PageHead
        title={user.legalName}
        back={applied ? { href: "/drivers", label: "Drivers" } : { href: "/passengers", label: "Passengers" }}
        actions={can("users.write") && (user.status === "active" ? (
          <ConfirmAction action={suspendUser} values={{ id }} button="Suspend account" tone="danger" title="Suspend this account?"
            body="They can't sign in, book or publish trips until the account is reinstated." reason="Reason" confirm="Suspend account" />
        ) : (
          <ConfirmAction action={reactivateUser} values={{ id }} button="Reinstate account" tone="primary" title="Reinstate this account?" body="They can sign in and book again." confirm="Reinstate account" />
        ))}
      />
      {user.status === "suspended" && <p className="notice bad"><strong>Account suspended.</strong> {user.statusReason}</p>}
      <div className="stack">
        <Section title="Account">
          <Facts rows={[
            ["Status", <Status key="s" value={user.status} />],
            ["Phone", `${user.phone}${user.phoneVerified ? " (verified)" : " (not verified)"}`],
            ["Email", user.email],
            ["Joined", formatDate(user.createdAt)],
            ["Emergency contact", user.emergencyContact && `${user.emergencyContact.name}, ${user.emergencyContact.phone}`],
            ["Bookings as passenger", `${counts.bookings}, ${counts.completedBookings} completed`],
            ...(applied ? [["Trips as driver", `${counts.trips}, ${counts.completedTrips} completed`], ["Rating", user.rating?.toFixed(1) ?? "No reviews yet"]] as [string, string][] : []),
          ]} />
        </Section>

        {applied && (
          <Section title="Driver verification" aside={can("verification.write") && <ReviewButtons action={decideDriver} id={id} what="driver" status={driver.status} />}>
            {driver.reason && <p className="notice">{driver.reason}</p>}
            <Facts rows={[
              ["Status", <Status key="s" value={driver.status} />],
              ["Date of birth", driver.dateOfBirth && formatDate(driver.dateOfBirth)],
              ["Identity document", file(driver.identityFileId, `${driver.identityType === "nin" ? "NIN" : label(driver.identityType ?? "none")} ${driver.identityNumberMasked ?? ""}`)],
              ["Driving licence", file(driver.licenceFileId, driver.licenceNumber ?? "Not given")],
              ["Licence valid", <Expiry key="e" date={driver.licenceExpiresOn} />],
              ["Selfie", file(driver.selfieFileId, "Photo")],
              ["Submitted", driver.submittedAt && formatDateTime(driver.submittedAt)],
              ["Last decision", driver.reviewedAt && formatDateTime(driver.reviewedAt)],
              ["Payout account", user.bankAccount && `${user.bankAccount.bankName} ${user.bankAccount.accountNumberMasked}, ${user.bankAccount.accountName}`],
            ]} />
          </Section>
        )}
        {user.vehicles.map((v) => (
          <div id={v.id} key={v.id}>
            <Section title={`Vehicle ${v.plateNumber}`} aside={can("verification.write") && <ReviewButtons action={decideVehicle} id={v.id} what="vehicle" status={v.status} />}>
              {v.reason && <p className="notice">{v.reason}</p>}
              <Facts rows={[
                ["Status", <Status key="s" value={v.status} />],
                ["Vehicle", `${v.make} ${v.model} ${v.year}, ${v.colour.toLowerCase()}`],
                ["Passenger seats", v.capacity],
                ...v.documents.map((d): [string, React.ReactNode] => [label(d.type), <span key={d.fileId}>{file(d.fileId, "Document")}{d.type !== "photo" && <>, <Expiry date={d.expiresOn} /></>}</span>]),
              ]} />
            </Section>
          </div>
        ))}

        {tickets && tickets.total > 0 && <Section title="Complaints and reports"><TicketTable rows={tickets.items} /></Section>}
        {trips && trips.total > 0 && <Section title="Latest trips as driver"><TripTable rows={trips.items} /></Section>}
        <Section title="Latest bookings" aside={bookings.total > bookings.items.length && <Link href={`/bookings?q=${encodeURIComponent(user.legalName)}`}>All bookings</Link>}>
          <BookingTable rows={bookings.items} />
        </Section>
      </div>
    </>
  );
}
