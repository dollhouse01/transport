import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { freezeWallet, requestWalletChange, unfreezeWallet } from "@/app/actions";
import { ActionForm, ConfirmAction } from "@/components/forms";
import { EntryTable } from "@/components/tables";
import { Figures, NoAccess, PageHead, Pager, Section } from "@/components/ui";
import { formatNaira, label } from "@/lib/format";
import { readList, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Wallet" };

export default async function WalletPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { api, can } = await requireSession();
  if (!can("payments.read")) return <NoAccess title="Wallet" />;
  const { id } = await params;
  const w = await api.wallet(id);
  if (!w) notFound();
  const { page } = await readList(searchParams, []);
  const entries = await api.walletEntries(id, { page });
  return (
    <>
      <PageHead title={`Wallet of ${w.owner.legalName}`} intro={<Link href={`/users/${w.owner.id}`}>Open the account</Link>} back={{ href: "/wallets", label: "Wallets" }}
        actions={can("payments.write") && (w.status === "active"
          ? <ConfirmAction action={freezeWallet} values={{ id }} button="Freeze wallet" tone="danger" title="Freeze this wallet?" body="Nothing in it can be spent. Refunds still arrive." reason="Reason" confirm="Freeze wallet" />
          : <ConfirmAction action={unfreezeWallet} values={{ id }} button="Unfreeze wallet" tone="primary" title="Unfreeze this wallet?" body="The money and credit in it can be spent again." confirm="Unfreeze wallet" />)} />
      {w.status === "frozen" && <p className="notice bad"><strong>Frozen.</strong> {w.statusReason}</p>}
      <div className="stack">
        <section className="card"><Figures rows={[["Balance", formatNaira(w.balanceKobo), "Their own money"], ["Ride2Geda credit", formatNaira(w.creditKobo), "Given by Ride2Geda"], ["Status", label(w.status)]]} /></section>
        {can("wallets.ask") && (
          <section className="card">
            <details className="more">
              <summary>Give credit or correct the balance</summary>
              <p className="notice">Nothing moves until another administrator approves it under <Link href="/approvals">Approvals</Link>.</p>
              <ActionForm action={requestWalletChange} values={{ id }} submit="Ask for approval" saved="Sent for approval." resetOnDone>
                <div className="settings">
                  <label className="field"><span>What</span><select name="bucket"><option value="credit">Ride2Geda credit</option><option value="balance">The customer&apos;s balance</option></select><small>Use credit to say sorry or reward. Change the balance only to correct a mistake.</small></label>
                  <label className="field"><span>Add or take away</span><select name="direction"><option value="add">Add</option><option value="take">Take away</option></select></label>
                  <label className="field"><span>Amount in naira</span><input name="amount" inputMode="decimal" required placeholder="2000" /></label>
                  <label className="field"><span>Credit expires</span><input name="expiresOn" type="date" /><small>Leave empty for credit that does not expire.</small></label>
                </div>
                <label className="field"><span>Reason. The customer will see this.</span><textarea name="note" rows={2} required maxLength={300} /></label>
              </ActionForm>
            </details>
          </section>
        )}
        <Section title="Entries"><EntryTable rows={entries.items} /><Pager page={entries} path={`/wallets/${id}`} noun="entry" plural="entries" values={{}} /></Section>
      </div>
    </>
  );
}
