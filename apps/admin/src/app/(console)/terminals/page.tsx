import type { Metadata } from "next";
import { createTerminal } from "@/app/actions";
import { TerminalFields, TerminalTable } from "@/components/fleet";
import { ActionForm } from "@/components/forms";
import { Filters, NoAccess, PageHead, Pager } from "@/components/ui";
import { readList, readParam, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Terminals" };

export default async function TerminalsPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, can } = await requireSession();
  if (!can("verification.read")) return <NoAccess title="Terminals" />;
  const query = { ...(await readList(searchParams, ["active", "closed"])), cityId: await readParam(searchParams, "cityId") };
  const [terminals, cities, companies] = await Promise.all([api.terminals(query), api.cities(), api.companies({ pageSize: 100 })]);
  return (
    <>
      <PageHead title="Terminals" intro="Where buses leave from and arrive, and which companies use each place." />
      <div className="stack">
        {can("verification.write") && (
          <section className="card">
            <details className="more">
              <summary>Add a terminal</summary>
              <ActionForm action={createTerminal} submit="Add terminal"><TerminalFields cities={cities} companies={companies.items} /></ActionForm>
            </details>
          </section>
        )}
        <section className="card">
          <Filters path="/terminals" q={query.q} status={query.status} statuses={["active", "closed"]} placeholder="Name, city or address" extra={{ name: "cityId", all: "Any city", value: query.cityId, options: cities.map((c) => [c.id, c.name]) }} />
          <TerminalTable rows={terminals.items} empty="No terminals match these filters." />
          <Pager page={terminals} path="/terminals" noun="terminal" values={query} />
        </section>
      </div>
    </>
  );
}
