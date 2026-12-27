import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { resetTwoStep, setAdminActive, setAdminPassword, setAdminRole, signOutAdmin } from "@/app/actions";
import { ConfirmAction } from "@/components/forms";
import { RoleField } from "@/components/roles";
import { AuditTable } from "@/components/tables";
import { Facts, NoAccess, PageHead, Section, Status, Table } from "@/components/ui";
import { formatAgo, formatDate, formatDateTime } from "@/lib/format";
import { ROLE_LABELS } from "@/lib/permissions";
import { requireSession, type Session } from "@/lib/session";

export const metadata: Metadata = { title: "Administrator" };

/** The API lists administrators but has no address for one, so look through the pages. */
async function findAdmin(api: Session["api"], id: string) {
  for (let page = 1; ; page++) {
    const list = await api.admins({ page, pageSize: 100 });
    const found = list.items.find((a) => a.id === id);
    if (found || page * list.pageSize >= list.total) return found;
  }
}

export default async function AdminPage({ params }: { params: Promise<{ id: string }> }) {
  const { api, admin: self, can } = await requireSession();
  if (!can("admins")) return <NoAccess title="Administrator" />;
  const { id } = await params;
  const a = await findAdmin(api, id);
  if (!a) notFound();
  const [sessions, audit] = await Promise.all([api.adminSessions(id), api.audit({ adminId: id, pageSize: 20 })]);
  const me = a.id === self.id;
  return (
    <>
      <PageHead title={a.name} intro={a.email} back={{ href: "/admins", label: "Administrators" }} actions={me ? <Link className="button plain" href="/account">Your own sign-in</Link> : (
        <>
          <ConfirmAction action={setAdminRole} values={{ id }} button="Change role" title={`Change ${a.name}'s role`} body="It applies to their next page." confirm="Save role"><RoleField value={a.role} /></ConfirmAction>
          <ConfirmAction action={setAdminPassword} values={{ id }} button="New password" title={`Set a new password for ${a.name}`} body="Give it to them privately." confirm="Save password">
            <label className="field"><span>New password</span><input name="password" type="password" required minLength={12} autoComplete="new-password" /><small>At least 12 characters.</small></label>
          </ConfirmAction>
          {a.twoStep && <ConfirmAction action={resetTwoStep} values={{ id }} button="Reset two-step sign-in" title="Turn off their two-step sign-in?" body="For someone who lost their phone. Make sure it is really them who asked: until they set it up again, their password alone opens the console." confirm="Turn off" />}
          <ConfirmAction action={setAdminActive} values={{ id, active: String(!a.active) }} button={a.active ? "Turn off access" : "Turn on access"} tone={a.active ? "danger" : "plain"}
            title={a.active ? `Turn off access for ${a.name}?` : `Turn on access for ${a.name}?`} body={a.active ? "They are signed out and can't sign in again." : "They can sign in again with their old password."} confirm={a.active ? "Turn off access" : "Turn on access"} />
        </>
      )} />
      <div className="stack">
        <Section title="Access">
          <Facts rows={[
            ["Role", ROLE_LABELS[a.role]], ["Access", <Status key="a" value={a.active ? "active" : "off"} />], ["Two-step sign-in", <Status key="t" value={a.twoStep ? "active" : "waiting"} text={a.twoStep ? "On" : "Off"} />],
            ["Last sign-in", a.lastLoginAt ? formatDateTime(a.lastLoginAt) : "Never"], ["Added", formatDate(a.createdAt)],
          ]} />
        </Section>
        <Section title="Signed in now" aside={sessions.length > 0 && !me && <ConfirmAction action={signOutAdmin} values={{ id }} button="Sign out everywhere" tone="danger" title={`Sign ${a.name} out everywhere?`} body="They can sign in again with their password." confirm="Sign them out" />}>
          <Table rows={sessions} empty="Not signed in anywhere." columns={[
            { head: "Device", cell: (s) => <>{s.userAgent ?? "Unknown"}{s.current && <strong> (this one)</strong>}</> }, { head: "Address", cell: (s) => s.ip ?? "–" }, { head: "Signed in", cell: (s) => formatDateTime(s.createdAt) }, { head: "Last used", cell: (s) => formatAgo(s.lastSeenAt) },
          ]} />
        </Section>
        <Section title="Latest work" aside={audit.total > audit.items.length && <Link href={`/audit?adminId=${id}`}>All entries</Link>}><AuditTable rows={audit.items} /></Section>
      </div>
    </>
  );
}
