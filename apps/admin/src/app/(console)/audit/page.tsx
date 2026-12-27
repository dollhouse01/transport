import type { Metadata } from "next";
import Link from "next/link";
import { Filters, NoAccess, PageHead, Pager, Table, Two } from "@/components/ui";
import type { AuditEntry } from "@/lib/api/interride-api";
import { describeDetail } from "@/lib/audit";
import { formatDateTime, label } from "@/lib/format";
import { readList, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Audit log" };

const PAGES: Record<string, string> = { user: "/users", trip: "/trips", booking: "/bookings", ticket: "/support" };

function Target({ entry: { targetType, targetId, detail } }: { entry: AuditEntry }) {
  const text = [detail.name, detail.reference, detail.plate, detail.booking].find((v) => typeof v === "string") as string | undefined;
  const name = text ?? label(targetType);
  const path = PAGES[targetType];
  return path && targetId ? <Link href={`${path}/${targetId}`}>{name}</Link> : name;
}

export default async function AuditPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, can } = await requireSession();
  if (!can("audit")) return <NoAccess title="Audit log" />;
  const { q, page } = await readList(searchParams, []);
  const entries = await api.audit({ q, page });
  return (
    <>
      <PageHead title="Audit log" intro="Every change an administrator makes, and every document they open. It can't be edited." />
      <section className="card">
        <Filters path="/audit" q={q} placeholder="Action, person or record" />
        <Table rows={entries.items} empty="Nothing recorded yet." columns={[
          { head: "When", cell: (e) => <span className="nowrap">{formatDateTime(e.createdAt)}</span> },
          { head: "Who", cell: (e) => <Two title={e.admin?.name ?? "System"} sub={e.ip} /> },
          { head: "Action", cell: (e) => label(e.action.replace(".", " ")) },
          { head: "Record", cell: (e) => <Target entry={e} /> },
          { head: "Detail", cell: (e) => describeDetail(e.detail) || "–" },
        ]} />
        <Pager page={entries} path="/audit" noun="entry" plural="entries" values={{ q }} />
      </section>
    </>
  );
}
