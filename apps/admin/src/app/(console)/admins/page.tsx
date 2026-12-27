import type { Metadata } from "next";
import Link from "next/link";
import { createAdmin } from "@/app/actions";
import { ActionForm } from "@/components/forms";
import { RoleField } from "@/components/roles";
import { NoAccess, PageHead, Pager, Section, Status, Table, Two } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { ROLE_LABELS } from "@/lib/permissions";
import { readList, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Administrators" };

export default async function AdminsPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, admin: self, can } = await requireSession();
  if (!can("admins")) return <NoAccess title="Administrators" />;
  const { page } = await readList(searchParams, []);
  const [admins, roles] = await Promise.all([api.admins({ page }), api.roles()]);
  const areas = roles[0]?.areas ?? [];
  return (
    <>
      <PageHead title="Administrators" intro="Give each person the smallest role that covers their work." />
      <div className="stack">
        <section className="card">
          <Table rows={admins.items} empty="No administrators." columns={[
            { head: "Name", cell: (a) => <Two title={<Link href={`/admins/${a.id}`}>{a.name}</Link>} sub={a.email} /> },
            { head: "Role", cell: (a) => ROLE_LABELS[a.role] },
            { head: "Access", cell: (a) => <Status value={a.active ? "active" : "off"} /> },
            { head: "Two-step sign-in", cell: (a) => <Status value={a.twoStep ? "active" : "waiting"} text={a.twoStep ? "On" : "Off"} /> },
            { head: "Last sign-in", cell: (a) => (a.lastLoginAt ? formatDateTime(a.lastLoginAt) : "Never") },
            { head: "", num: true, cell: (a) => (a.id === self.id ? "You" : <Link className="button plain" href={`/admins/${a.id}`}>Manage</Link>) },
          ]} />
          <Pager page={admins} path="/admins" noun="administrator" values={{}} />
        </section>
        <section className="card">
          <details className="more">
            <summary>Add an administrator</summary>
            <ActionForm action={createAdmin} submit="Add administrator" saved="Added." resetOnDone>
              <div className="settings">
                <label className="field"><span>Name</span><input name="name" required maxLength={100} /></label>
                <label className="field"><span>Email</span><input name="email" type="email" required maxLength={200} autoComplete="off" /></label>
                <label className="field"><span>First password</span><input name="password" type="password" required minLength={12} autoComplete="new-password" /><small>At least 12 characters. Give it to them privately.</small></label>
                <RoleField />
              </div>
            </ActionForm>
          </details>
        </section>
        <Section title="What each role can do">
          <Table rows={areas.map((a) => ({ id: a.area, area: a.area }))} empty="No roles." columns={[
            { head: "Area", cell: (a) => a.area },
            ...roles.map((r) => ({ head: ROLE_LABELS[r.role], cell: ({ area }: { area: string }) => { const x = r.areas.find((y) => y.area === area); return x?.write ? "Read and change" : x?.read ? "Read" : <span className="muted">No access</span>; } })),
          ]} />
        </Section>
      </div>
    </>
  );
}
