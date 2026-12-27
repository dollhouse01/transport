import type { Metadata } from "next";
import Link from "next/link";
import { ExportLink, Filters, PageHead, Pager, Status, Table, Two } from "@/components/ui";
import { formatDate, formatNaira, formatNumber, label } from "@/lib/format";
import { readChoice, readList, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";
import { ACCOUNT_STATUSES, VERIFICATION_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Customers" };
const SORTS = [["spent", "Spent most"], ["bookings", "Most bookings"], ["last_booking", "Booked last"]] as const;

export default async function CustomersPage({ searchParams }: { searchParams: SearchParams }) {
  const { api } = await requireSession();
  const query = {
    ...(await readList(searchParams, ACCOUNT_STATUSES)),
    kycStatus: await readChoice(searchParams, "kycStatus", VERIFICATION_STATUSES),
    sort: await readChoice(searchParams, "sort", SORTS.map(([id]) => id)),
  };
  const customers = await api.customers(query);
  return (
    <>
      <PageHead title="Customers" intro="Everyone who travels, including drivers who have booked a seat themselves." actions={<ExportLink list="customers" values={query} />} />
      <section className="card">
        <Filters path="/customers" q={query.q} status={query.status} statuses={ACCOUNT_STATUSES} placeholder="Name, phone or email" extra={[
          { name: "kycStatus", all: "Any KYC", value: query.kycStatus, options: VERIFICATION_STATUSES.map((s) => [s, `KYC: ${label(s).toLowerCase()}`]) },
          { name: "sort", all: "Newest first", value: query.sort, options: SORTS },
        ]} />
        <Table rows={customers.items} empty="No customers match these filters." columns={[
          { head: "Customer", cell: (c) => <Two title={<Link href={`/users/${c.id}`}>{c.legalName}</Link>} sub={c.phone} /> },
          { head: "Account", cell: (c) => <Two title={<Status value={c.status} />} sub={c.isDriver ? "Also drives" : null} /> },
          { head: "KYC", cell: (c) => <Status value={c.kycStatus} /> },
          { head: "Bookings", num: true, cell: (c) => formatNumber(c.bookings) },
          { head: "Spent", num: true, cell: (c) => formatNaira(c.spentKobo) },
          { head: "Wallet", num: true, cell: (c) => (c.walletKobo ? formatNaira(c.walletKobo) : "–") },
          { head: "Last booking", cell: (c) => <span className="nowrap">{c.lastBookingAt ? formatDate(c.lastBookingAt) : "–"}</span> },
          { head: "Joined", cell: (c) => <span className="nowrap">{formatDate(c.createdAt)}</span> },
        ]} />
        <Pager page={customers} path="/customers" noun="customer" values={query} />
      </section>
    </>
  );
}
