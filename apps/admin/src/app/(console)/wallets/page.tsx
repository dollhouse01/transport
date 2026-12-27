import type { Metadata } from "next";
import Link from "next/link";
import { ExportLink, Figures, Filters, NoAccess, PageHead, Pager, Status, Table, Two } from "@/components/ui";
import { formatDate, formatNaira, formatNumber } from "@/lib/format";
import { readList, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Wallets" };

export default async function WalletsPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, can } = await requireSession();
  if (!can("payments.read")) return <NoAccess title="Wallets" />;
  const query = await readList(searchParams, ["active", "frozen"]);
  const [wallets, totals, settings] = await Promise.all([api.wallets(query), api.walletsSummary(), api.settings()]);
  return (
    <>
      <PageHead title="Wallets" intro="Balance is the customer's own money. Credit is given by Ride2Geda and can expire. Both pay for bookings; neither can be withdrawn." actions={<ExportLink list="wallet-entries" />} />
      <div className="stack">
        <section className="card">
          <Figures rows={[
            ["Customers' money", formatNaira(totals.balanceKobo), "Owed to customers"], ["Ride2Geda credit", formatNaira(totals.creditKobo), "Given and not yet spent"], ["Wallets", formatNumber(totals.wallets), `${formatNumber(totals.frozen)} frozen`],
            ["Top-ups", settings.walletTopUpsEnabled ? "On" : "Off", settings.walletTopUpsEnabled ? `Up to ${formatNaira(settings.walletLimitKobo)}, or ${formatNaira(settings.walletLimitVerifiedKobo)} after KYC` : "Customers can't add money. A super admin can change this in Settings"],
          ]} />
        </section>
        <section className="card">
          <Filters path="/wallets" q={query.q} status={query.status} statuses={["active", "frozen"]} placeholder="Name or phone" />
          <Table rows={wallets.items} empty="No wallets match these filters." columns={[
            { head: "Owner", cell: (w) => <Two title={<Link href={`/wallets/${w.id}`}>{w.owner.legalName}</Link>} sub={w.owner.phone} /> },
            { head: "Balance", num: true, cell: (w) => formatNaira(w.balanceKobo) },
            { head: "Credit", num: true, cell: (w) => formatNaira(w.creditKobo) },
            { head: "Status", cell: (w) => <Two title={<Status value={w.status} />} sub={w.statusReason} /> },
            { head: "Opened", cell: (w) => <span className="nowrap">{formatDate(w.createdAt)}</span> },
          ]} />
          <Pager page={wallets} path="/wallets" noun="wallet" values={query} />
        </section>
      </div>
    </>
  );
}
