import type { Metadata } from "next";
import Link from "next/link";
import { approve, decline } from "@/app/actions";
import { ConfirmAction } from "@/components/forms";
import { Filters, NoAccess, PageHead, Pager, Status, Table, Two } from "@/components/ui";
import { formatDateTime, formatNaira } from "@/lib/format";
import { readChoice, readList, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";
import { APPROVAL_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Approvals" };

export default async function ApprovalsPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, admin, can } = await requireSession();
  if (!can("payments.read")) return <NoAccess title="Approvals" />;
  const query = { ...(await readList(searchParams, APPROVAL_STATUSES)), type: await readChoice(searchParams, "type", ["wallet_change", "refund"]) };
  const [approvals, settings] = await Promise.all([api.approvals(query), api.settings()]);
  return (
    <>
      <PageHead title="Approvals" intro={`Changes to a wallet, and refunds above ${formatNaira(settings.refundApprovalAboveKobo)}, need two administrators: one asks, another approves.`} />
      <section className="card">
        <Filters path="/approvals" q={query.q} status={query.status} statuses={APPROVAL_STATUSES} placeholder="Name or booking" extra={{ name: "type", all: "Any request", value: query.type, options: [["wallet_change", "Wallet changes"], ["refund", "Refunds"]] }} />
        <Table rows={approvals.items} empty="No requests match these filters." columns={[
          { head: "Request", cell: (a) => <Two title={<Link href={`/${a.targetType === "wallet" ? "wallets" : "payments"}/${a.targetId}`}>{a.summary}</Link>} sub={a.reason} /> },
          { head: "Amount", num: true, cell: (a) => formatNaira(a.amountKobo) },
          { head: "Asked by", cell: (a) => <Two title={a.requestedBy.name} sub={formatDateTime(a.createdAt)} /> },
          { head: "Status", cell: (a) => <Two title={<Status value={a.status} />} sub={a.decidedBy && [a.decidedBy.name, a.decisionNote].filter(Boolean).join(": ")} /> },
          { head: "", num: true, cell: (a) => a.status === "waiting" && can("payments.write") && (
            <div className="row-actions">
              {a.requestedBy.id === admin.id ? <small>You asked for this. Someone else has to approve it.</small> : (
                <ConfirmAction action={approve} values={{ id: a.id }} button="Approve" tone="primary" title="Approve this request?" body={`${a.summary}: ${formatNaira(a.amountKobo)}. It happens at once and can't be undone.`} confirm="Approve">
                  <label className="field"><span>Note, if you want</span><input name="note" maxLength={300} /></label>
                </ConfirmAction>
              )}
              <ConfirmAction action={decline} values={{ id: a.id }} button="Decline" tone="danger" title="Decline this request?" body="Nothing moves. The person who asked sees your reason." reason="Reason" confirm="Decline" />
            </div>
          ) },
        ]} />
        <Pager page={approvals} path="/approvals" noun="request" values={query} />
      </section>
    </>
  );
}
