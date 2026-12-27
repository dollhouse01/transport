import type { Metadata } from "next";
import Link from "next/link";
import { createCompany } from "@/app/actions";
import { CompanyFields } from "@/components/fleet";
import { ActionForm } from "@/components/forms";
import { Filters, NoAccess, PageHead, Pager, Status, Table, Two } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { readList, readParam, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";
import { VERIFICATION_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Bus companies" };
const STATUSES = VERIFICATION_STATUSES.filter((s) => s !== "not_submitted" && s !== "expired");

export default async function CompaniesPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, can } = await requireSession();
  if (!can("verification.read")) return <NoAccess title="Bus companies" />;
  const query = { ...(await readList(searchParams, STATUSES)), cityId: await readParam(searchParams, "cityId") };
  const [companies, cities] = await Promise.all([api.companies(query), api.cities()]);
  return (
    <>
      <PageHead title="Bus companies" intro="Transport companies and their registration. These are records only: no bus seat is sold in the app yet." />
      <div className="stack">
        {can("verification.write") && (
          <section className="card">
            <details className="more">
              <summary>Register a company</summary>
              <ActionForm action={createCompany} submit="Register company"><CompanyFields cities={cities} /></ActionForm>
            </details>
          </section>
        )}
        <section className="card">
          <Filters path="/companies" q={query.q} status={query.status} statuses={STATUSES} placeholder="Name, RC number or phone" extra={{ name: "cityId", all: "Any city", value: query.cityId, options: cities.map((c) => [c.id, c.name]) }} />
          <Table rows={companies.items} empty="No companies match these filters." columns={[
            { head: "Company", cell: (c) => <Two title={<Link href={`/companies/${c.id}`}>{c.name}</Link>} sub={c.rcNumber} /> },
            { head: "City", cell: (c) => c.city.name },
            { head: "KYC", cell: (c) => <Status value={c.status} /> },
            { head: "Buses", num: true, cell: (c) => c.counts.buses },
            { head: "Drivers", num: true, cell: (c) => c.counts.drivers },
            { head: "Terminals", num: true, cell: (c) => c.counts.terminals },
            { head: "Departures", num: true, cell: (c) => c.counts.schedules },
            { head: "Registered", cell: (c) => <span className="nowrap">{formatDate(c.createdAt)}</span> },
          ]} />
          <Pager page={companies} path="/companies" noun="company" plural="companies" values={query} />
        </section>
      </div>
    </>
  );
}
