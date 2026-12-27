import type { Metadata } from "next";
import { createBus } from "@/app/actions";
import { BusFields, BusTable } from "@/components/fleet";
import { ActionForm } from "@/components/forms";
import { Filters, NoAccess, PageHead, Pager } from "@/components/ui";
import { label } from "@/lib/format";
import { readChoice, readList, readParam, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";
import { SERVICE_STATUSES, VERIFICATION_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Buses" };
const STATUSES = VERIFICATION_STATUSES.filter((s) => s !== "not_submitted");

export default async function BusesPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, can } = await requireSession();
  if (!can("verification.read")) return <NoAccess title="Buses" />;
  const query = { ...(await readList(searchParams, STATUSES)), companyId: await readParam(searchParams, "companyId"), service: await readChoice(searchParams, "service", SERVICE_STATUSES) };
  const [buses, companies] = await Promise.all([api.buses(query), api.companies({ pageSize: 100 })]);
  const names = companies.items.map((c) => [c.id, c.name] as const);
  return (
    <>
      <PageHead title="Buses" intro="Every bus registered by a company. A bus goes on the timetable once its papers are approved and it is in service." />
      <div className="stack">
        {can("verification.write") && (
          <section className="card">
            <details className="more">
              <summary>Add a bus</summary>
              <ActionForm action={createBus} submit="Add bus">
                <div className="settings">
                  <label className="field"><span>Company</span><select name="companyId" required defaultValue={query.companyId ?? ""}><option value="" disabled>Choose a company</option>{names.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
                  <BusFields />
                </div>
              </ActionForm>
            </details>
          </section>
        )}
        <section className="card">
          <Filters path="/buses" q={query.q} status={query.status} statuses={STATUSES} placeholder="Plate, make or company" extra={[
            { name: "service", all: "Any service", value: query.service, options: SERVICE_STATUSES.map((s) => [s, label(s)]) }, { name: "companyId", all: "Any company", value: query.companyId, options: names },
          ]} />
          <BusTable rows={buses.items} empty="No buses match these filters." />
          <Pager page={buses} path="/buses" noun="bus" plural="buses" values={query} />
        </section>
      </div>
    </>
  );
}
