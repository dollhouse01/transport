import type { Metadata } from "next";
import Link from "next/link";
import { Expiry, ExportLink, Filters, PageHead, Pager, Status, Table, Two } from "@/components/ui";
import { count, formatDate, formatNaira, formatNumber } from "@/lib/format";
import { readChoice, readList, readParam, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";
import { VERIFICATION_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Drivers" };
const STATUSES = VERIFICATION_STATUSES.filter((s) => s !== "not_submitted");
const SORTS = [["trips", "Most trips"], ["rating", "Best rated"], ["earned", "Earned most"]] as const;

export default async function DriversPage({ searchParams }: { searchParams: SearchParams }) {
  const { api } = await requireSession();
  const { q, status, page } = await readList(searchParams, STATUSES);
  const sort = await readChoice(searchParams, "sort", SORTS.map(([id]) => id));
  const companyId = await readParam(searchParams, "companyId");
  const query = { q, driverStatus: status, sort, companyId };
  const drivers = await api.drivers({ ...query, page });
  return (
    <>
      <PageHead title="Drivers" intro="Everyone who has applied to drive. A driver can publish trips only while both the driver and the vehicle are approved." actions={<ExportLink list="drivers" values={query} />} />
      <section className="card">
        <Filters path="/drivers" q={q} status={status} statuses={STATUSES} placeholder="Name or phone" keep={{ companyId }} extra={{ name: "sort", all: "Newest first", value: sort, options: SORTS }} />
        <Table rows={drivers.items} empty="No drivers match these filters." columns={[
          { head: "Driver", cell: (d) => <Two title={<Link href={`/users/${d.id}`}>{d.legalName}</Link>} sub={d.phone} /> },
          { head: "Verification", cell: (d) => <Two title={<Status value={d.driverStatus} />} sub={d.status === "suspended" ? "Account suspended" : null} /> },
          { head: "Drives for", cell: (d) => (d.company ? <Two title={d.company.name} sub={count(d.vehicles, "own vehicle")} /> : <Two title="Themselves" sub={count(d.vehicles, "vehicle")} />) },
          { head: "Rating", num: true, cell: (d) => <Two title={d.rating?.toFixed(1) ?? "–"} sub={count(d.reviewCount, "review")} /> },
          { head: "Trips", num: true, cell: (d) => <Two title={formatNumber(d.completedTrips)} sub={d.cancelledTrips ? `${d.cancelledTrips} cancelled` : null} /> },
          { head: "Paid out", num: true, cell: (d) => formatNaira(d.earnedKobo) },
          { head: "Licence", cell: (d) => <Expiry date={d.licenceExpiresOn} /> },
          { head: "Last trip", cell: (d) => <span className="nowrap">{d.lastTripAt ? formatDate(d.lastTripAt) : "–"}</span> },
        ]} />
        <Pager page={drivers} path="/drivers" noun="driver" values={{ q, status, sort, companyId }} />
      </section>
    </>
  );
}
