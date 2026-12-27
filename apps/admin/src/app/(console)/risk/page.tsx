import type { Metadata } from "next";
import { RiskTable } from "@/components/tables";
import { Filters, NoAccess, PageHead, Pager } from "@/components/ui";
import { label } from "@/lib/format";
import { readChoice, readList, readParam, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";
import { RISK_KINDS, RISK_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Risk" };

export default async function RiskPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, can } = await requireSession();
  if (!can("verification.read")) return <NoAccess title="Risk" />;
  const query = { ...(await readList(searchParams, RISK_STATUSES)), kind: await readChoice(searchParams, "kind", RISK_KINDS), userId: await readParam(searchParams, "userId") };
  const flags = await api.riskFlags(query);
  return (
    <>
      <PageHead title="Risk" intro="Patterns that may mean misuse, looked for every hour. A flag restricts nobody: a person looks and decides." />
      <section className="card">
        <Filters path="/risk" q={query.q} status={query.status} statuses={RISK_STATUSES} placeholder="Name or detail" keep={{ userId: query.userId }} extra={{ name: "kind", all: "Any reason", value: query.kind, options: RISK_KINDS.map((k) => [k, label(k)]) }} />
        <RiskTable rows={flags.items} write={can("verification.write")} empty="No flags match these filters." />
        <Pager page={flags} path="/risk" noun="flag" values={query} />
      </section>
    </>
  );
}
