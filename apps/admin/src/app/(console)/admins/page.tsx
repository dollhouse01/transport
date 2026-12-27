import type { Metadata } from "next";
import { createAdmin, setAdminActive, setAdminRole } from "@/app/actions";
import { ActionForm, ConfirmAction } from "@/components/forms";
import { NoAccess, PageHead, Pager, Section, Status, Table, Two } from "@/components/ui";
import type { AdminRole } from "@/lib/api/interride-api";
import { formatDateTime } from "@/lib/format";
import { ROLE_LABELS } from "@/lib/permissions";
import { readList, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Administrators" };

const RoleField = ({ value }: { value?: AdminRole }) => (
  <label className="field"><span>Role</span>
    <select name="role" defaultValue={value ?? "support"}>{Object.entries(ROLE_LABELS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
  </label>
);

export default async function AdminsPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, admin: self, can } = await requireSession();
  if (!can("admins")) return <NoAccess title="Administrators" />;
  const { page } = await readList(searchParams, []);
  const admins = await api.admins({ page });
  return (
    <>
      <PageHead title="Administrators" intro="Give each person the smallest role that covers their work." />
      <div className="stack">
        <section className="card">
          <Table rows={admins.items} empty="No administrators." columns={[
            { head: "Name", cell: (a) => <Two title={a.name} sub={a.email} /> },
            { head: "Role", cell: (a) => ROLE_LABELS[a.role] },
            { head: "Access", cell: (a) => <Status value={a.active ? "active" : "off"} /> },
            { head: "Last sign-in", cell: (a) => (a.lastLoginAt ? formatDateTime(a.lastLoginAt) : "Never") },
            { head: "", num: true, cell: (a) => (a.id === self.id ? "You" : (
              <div className="row-actions">
                <ConfirmAction action={setAdminRole} values={{ id: a.id }} button="Change role" title={`Change ${a.name}'s role`} body="It applies to their next page." confirm="Save role"><RoleField value={a.role} /></ConfirmAction>
                <ConfirmAction action={setAdminActive} values={{ id: a.id, active: String(!a.active) }} button={a.active ? "Turn off access" : "Turn on access"} tone={a.active ? "danger" : "plain"}
                  title={a.active ? `Turn off access for ${a.name}?` : `Turn on access for ${a.name}?`} body={a.active ? "They are signed out and can't sign in again." : "They can sign in again with their old password."} confirm={a.active ? "Turn off access" : "Turn on access"} />
              </div>
            )) },
          ]} />
          <Pager page={admins} path="/admins" noun="administrator" values={{}} />
        </section>
        <Section title="Add an administrator">
          <ActionForm action={createAdmin} submit="Add administrator" saved="Added." resetOnDone>
            <div className="settings">
              <label className="field"><span>Name</span><input name="name" required maxLength={100} /></label>
              <label className="field"><span>Email</span><input name="email" type="email" required maxLength={200} autoComplete="off" /></label>
              <label className="field"><span>First password</span><input name="password" type="password" required minLength={12} autoComplete="new-password" /><small>At least 12 characters. Give it to them privately.</small></label>
              <RoleField />
            </div>
          </ActionForm>
        </Section>
      </div>
    </>
  );
}
