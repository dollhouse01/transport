import type { Metadata } from "next";
import { AuditTable } from "@/components/tables";
import { Filters, NoAccess, PageHead, Pager } from "@/components/ui";
import { readDates, readList, readParam, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Audit log" };

export default async function AuditPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, can } = await requireSession();
  if (!can("audit")) return <NoAccess title="Audit log" />;
  const { q, page } = await readList(searchParams, []);
  const query = { q, adminId: await readParam(searchParams, "adminId"), targetId: await readParam(searchParams, "targetId"), ...(await readDates(searchParams)) };
  const [entries, admins] = await Promise.all([api.audit({ ...query, page }), api.admins({ pageSize: 100 })]);
  return (
    <>
      <PageHead title="Audit log" intro="Every change an administrator makes, and every document they open. It can't be edited." />
      <section className="card">
        <Filters path="/audit" q={q} placeholder="Action, person or record" dates={query} keep={{ targetId: query.targetId }} extra={{ name: "adminId", all: "Anyone", value: query.adminId, options: admins.items.map((a) => [a.id, a.name]) }} />
        <AuditTable rows={entries.items} empty="Nothing matches these filters." />
        <Pager page={entries} path="/audit" noun="entry" plural="entries" values={query} />
      </section>
    </>
  );
}
