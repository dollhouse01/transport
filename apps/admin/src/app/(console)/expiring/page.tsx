import type { Metadata } from "next";
import Link from "next/link";
import { Expiry, Filters, NoAccess, PageHead, Pager, Table } from "@/components/ui";
import type { ExpiringDocument } from "@/lib/api/interride-api";
import { label } from "@/lib/format";
import { readChoice, readList, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";
import { EXPIRING_KINDS } from "@/lib/statuses";

export const metadata: Metadata = { title: "Expiring papers" };
const PATHS: Record<ExpiringDocument["targetType"], string> = { user: "/users", vehicle: "/vehicles", bus: "/buses", company: "/companies" };

export default async function ExpiringPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, can } = await requireSession();
  if (!can("verification.read")) return <NoAccess title="Expiring papers" />;
  const { page } = await readList(searchParams, []);
  const kind = await readChoice(searchParams, "kind", EXPIRING_KINDS);
  const days = await readChoice(searchParams, "days", ["7", "60", "90"]);
  const papers = await api.expiring({ page, kind, days: Number(days ?? 30) });
  return (
    <>
      <PageHead title="Expiring papers" intro="Licences, insurance and certificates that have expired or soon will. Ask for a new one before a trip has to stop." />
      <section className="card">
        <Filters path="/expiring" extra={[
          { name: "days", all: "Next 30 days", value: days, options: [["7", "Next 7 days"], ["60", "Next 60 days"], ["90", "Next 90 days"]] },
          { name: "kind", all: "Any paper", value: kind, options: EXPIRING_KINDS.map((k) => [k, label(k)]) },
        ]} />
        <Table rows={papers.items.map((p) => ({ ...p, id: `${p.kind}-${p.targetId}-${p.expiresOn}` }))} empty="Nothing expires in this time." columns={[
          { head: "Belongs to", cell: (p) => <Link href={`${PATHS[p.targetType]}/${p.targetId}`}>{p.name}</Link> },
          { head: "Paper", cell: (p) => label(p.kind) },
          { head: "Expires", cell: (p) => <Expiry date={p.expiresOn} /> },
        ]} />
        <Pager page={papers} path="/expiring" noun="paper" values={{ kind, days }} />
      </section>
    </>
  );
}
