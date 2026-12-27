import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { addTicketNote, assignTicketToMe, updateTicket } from "@/app/actions";
import { ActionForm, ConfirmAction } from "@/components/forms";
import { Facts, NoAccess, PageHead, Section, Status } from "@/components/ui";
import { formatAgo, formatDateTime, label } from "@/lib/format";
import { requireSession } from "@/lib/session";
import { TICKET_PRIORITIES, TICKET_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Ticket" };

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { api, admin, can } = await requireSession();
  if (!can("tickets.read")) return <NoAccess title="Ticket" />;
  const t = await api.ticket((await params).id);
  if (!t) notFound();
  const write = can("support.write");
  const sos = t.category === "sos" && t.status !== "resolved" && t.status !== "closed";
  return (
    <>
      <PageHead title={t.subject} intro={`${t.reference}, reported ${formatAgo(t.createdAt)}`} back={{ href: "/support", label: "Support" }}
        actions={write && t.assignedTo?.id !== admin.id && (
          <ConfirmAction action={assignTicketToMe} values={{ id: t.id }} button="Assign to me" title="Take this ticket?" body={t.assignedTo ? `It is with ${t.assignedTo.name} now.` : "Nobody has taken it yet."} confirm="Assign to me" />
        )} />
      {sos && (
        <p className="notice bad"><strong>SOS alert.</strong> Call {t.user ? `${t.user.legalName} on ${t.user.phone}` : "the person who raised it"} first.{" "}
          {t.location && <a href={`https://www.google.com/maps?q=${t.location.lat},${t.location.lng}`} target="_blank" rel="noreferrer">Where the alert was sent from</a>}
        </p>
      )}
      <div className="split">
        <div className="stack">
          <Section title="What was reported">
            <p className="quote">{t.description}</p>
            {t.evidenceFileIds.length > 0 && can("verification.read") && <p>Evidence: {t.evidenceFileIds.map((f, i) => <span key={f}>{i > 0 && ", "}<a href={`/files/${encodeURIComponent(f)}`} target="_blank" rel="noreferrer">File {i + 1}</a></span>)}</p>}
          </Section>
          {t.resolution && <Section title="Resolution"><p className="quote">{t.resolution}</p></Section>}
          <Section title="Notes for staff">
            {t.notes.length === 0 ? <p className="intro">No notes yet.</p> : (
              <ol className="timeline">{t.notes.map((n) => <li key={n.id}><span className="quote">{n.body}</span><small>{n.adminName}, {formatDateTime(n.createdAt)}</small></li>)}</ol>
            )}
            {write && (
              <ActionForm action={addTicketNote} values={{ id: t.id }} submit="Add note" resetOnDone>
                <label className="field"><span>New note. Only staff see it.</span><textarea name="body" rows={3} required maxLength={2000} /></label>
              </ActionForm>
            )}
          </Section>
        </div>
        <div className="stack">
          <Section title="Details">
            <Facts rows={[
              ["Status", <Status key="s" value={t.status} />], ["Type", label(t.category)], ["Priority", label(t.priority)],
              ["Reported by", t.user && <Link key="u" href={`/users/${t.user.id}`}>{t.user.legalName}</Link>], ["Phone", t.user?.phone],
              ["Assigned to", t.assignedTo?.name ?? "Nobody"],
              ["Booking", t.bookingId && <Link key="b" href={`/bookings/${t.bookingId}`}>Open booking</Link>],
              ["Trip", t.tripId && <Link key="t" href={`/trips/${t.tripId}`}>Open trip</Link>],
            ]} />
          </Section>
          {write && (
            <Section title="Update">
              <ActionForm key={t.updatedAt} action={updateTicket} values={{ id: t.id }} submit="Save" saved="Saved.">
                <label className="field"><span>Status</span><select name="status" defaultValue={t.status}>{TICKET_STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
                <label className="field"><span>Priority</span><select name="priority" defaultValue={t.priority}>{TICKET_PRIORITIES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
                <label className="field"><span>Resolution. The user sees this.</span><textarea name="resolution" rows={3} maxLength={2000} defaultValue={t.resolution ?? ""} /></label>
              </ActionForm>
            </Section>
          )}
        </div>
      </div>
    </>
  );
}
