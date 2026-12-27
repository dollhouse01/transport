import type { Metadata } from "next";
import Link from "next/link";
import { Filters, NoAccess, PageHead, Pager, Status, Table, Two } from "@/components/ui";
import { formatAgo, formatDateTime, label } from "@/lib/format";
import { readChoice, readList, readParam, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";
import { KYC_SUBJECTS, VERIFICATION_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "KYC desk" };
const STATUSES = VERIFICATION_STATUSES.filter((s) => s !== "not_submitted");

export default async function KycPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, admin, can } = await requireSession();
  if (!can("verification.read")) return <NoAccess title="KYC desk" />;
  const list = await readList(searchParams, STATUSES);
  // The desk opens on what is waiting; "any" shows everything.
  const all = (await readParam(searchParams, "view")) === "all";
  const status = list.status ?? (all ? undefined : "pending");
  const subjectType = await readChoice(searchParams, "subjectType", KYC_SUBJECTS);
  const who = await readChoice(searchParams, "who", ["me", "none"]);
  const cases = await api.kycCases({ ...list, status, subjectType, assignedTo: who === "me" ? admin.id : who });
  const view = all ? "all" : undefined;
  return (
    <>
      <PageHead title="KYC desk" intro="Customers, drivers and bus companies who sent their identity papers, longest waiting first. A check only gives an answer; you decide." />
      <nav className="tabs" aria-label="Views">
        <Link href="/kyc" aria-current={all ? undefined : "page"}>Waiting</Link>
        <Link href="/kyc?view=all" aria-current={all ? "page" : undefined}>All cases</Link>
      </nav>
      <section className="card">
        <Filters path="/kyc" q={list.q} status={list.status} statuses={all ? STATUSES : undefined} placeholder="Name or phone" keep={{ view }} extra={[
          { name: "subjectType", all: "Anyone", value: subjectType, options: [["customer", "Customers"], ["driver", "Drivers"], ["company", "Companies"]] },
          { name: "who", all: "Any officer", value: who, options: [["me", "Mine"], ["none", "Not taken"]] },
        ]} />
        <Table rows={cases.items} empty={all ? "No cases match these filters." : "Nobody is waiting."} columns={[
          { head: "Name", cell: (c) => <Two title={<Link href={`/kyc/${c.id}`}>{c.name}</Link>} sub={c.phone} /> },
          { head: "Type", cell: (c) => label(c.subjectType) },
          { head: "Status", cell: (c) => <Status value={c.status} /> },
          { head: "Checks", cell: (c) => (c.checks.length ? <span className="checks">{c.checks.map((k) => <Status key={k.id} value={k.status} text={`${label(k.type)}: ${label(k.status).toLowerCase()}`} />)}</span> : "None run") },
          { head: "Officer", cell: (c) => c.assignedTo?.name ?? "Nobody" },
          { head: "Sent", cell: (c) => <Two title={<span className="nowrap">{formatDateTime(c.submittedAt)}</span>} sub={formatAgo(c.submittedAt)} /> },
        ]} />
        <Pager page={cases} path="/kyc" noun="case" values={{ q: list.q, status: list.status, view, subjectType, who }} />
      </section>
    </>
  );
}
