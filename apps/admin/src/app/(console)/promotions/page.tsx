import type { Metadata } from "next";
import { createPromotion, setPromotionActive } from "@/app/actions";
import { ActionForm, ConfirmAction } from "@/components/forms";
import { Filters, Meter, NoAccess, PageHead, Pager, Status, Table, Two } from "@/components/ui";
import type { Promotion } from "@/lib/api/interride-api";
import { count, formatDate, formatNaira, formatNumber, today } from "@/lib/format";
import { readList, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Promotions" };

function stateOf(p: Promotion, now: string) {
  if (!p.active) return <Status value="off" text="Stopped" />;
  if (p.endsAt < now) return <Status value="off" text="Ended" />;
  if (p.startsAt > now) return <Status value="waiting" text="Not started" />;
  return p.usageLimit !== null && p.used >= p.usageLimit ? <Status value="off" text="Used up" /> : <Status value="running" />;
}

export default async function PromotionsPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, can } = await requireSession();
  if (!can("payments.read")) return <NoAccess title="Promotions" />;
  const query = await readList(searchParams, ["active", "ended"]);
  const promotions = await api.promotions(query);
  const now = new Date().toISOString();
  const write = can("payments.write");
  return (
    <>
      <PageHead title="Promotions" intro="A code a customer types in the app once, for credit in their wallet." />
      <div className="stack">
        {write && (
          <section className="card">
            <details className="more">
              <summary>Make a code</summary>
              <ActionForm action={createPromotion} submit="Make code" saved="The code is ready." resetOnDone>
                <div className="settings">
                  <label className="field"><span>Code</span><input name="code" required minLength={4} maxLength={20} autoCapitalize="characters" /><small>4 to 20 letters and digits.</small></label>
                  <label className="field"><span>Description</span><input name="description" required maxLength={200} /></label>
                  <label className="field"><span>Credit in naira</span><input name="amount" inputMode="decimal" required placeholder="1000" /></label>
                  <label className="field"><span>Credit lasts</span><div className="with-unit"><input name="validDays" type="number" min={1} max={365} required defaultValue={90} /> days after it is used</div></label>
                  <label className="field"><span>First day</span><input name="from" type="date" required defaultValue={today()} /></label>
                  <label className="field"><span>Last day</span><input name="to" type="date" required /></label>
                  <label className="field"><span>How many people can use it</span><input name="limit" type="number" min={1} /><small>Leave empty for no limit.</small></label>
                </div>
                <label className="check"><input type="checkbox" name="newCustomersOnly" /> Only for customers who have never paid for a booking</label>
              </ActionForm>
            </details>
          </section>
        )}
        <section className="card">
          <Filters path="/promotions" q={query.q} status={query.status} statuses={["active", "ended"]} placeholder="Code or description" />
          <Table rows={promotions.items} empty="No codes match these filters." columns={[
            { head: "Code", cell: (p) => <Two title={<strong>{p.code}</strong>} sub={p.description} /> },
            { head: "Credit", num: true, cell: (p) => <Two title={formatNaira(p.creditKobo)} sub={`for ${count(p.creditValidDays, "day")}`} /> },
            { head: "Runs", cell: (p) => <span className="nowrap">{formatDate(p.startsAt)} to {formatDate(p.endsAt)}</span> },
            { head: "Used", cell: (p) => (p.usageLimit ? <span className="bar-cell"><Meter percent={Math.round((p.used / p.usageLimit) * 100)} name={`${p.code} used`} /><span>{formatNumber(p.used)} of {formatNumber(p.usageLimit)}</span></span> : formatNumber(p.used)) },
            { head: "Who", cell: (p) => (p.newCustomersOnly ? "New customers" : "Everyone") },
            { head: "Status", cell: (p) => stateOf(p, now) },
            { head: "", num: true, cell: (p) => write && p.endsAt > now && (
              <div className="row-actions"><ConfirmAction action={setPromotionActive} values={{ id: p.id, active: String(!p.active) }} button={p.active ? "Stop" : "Start again"} tone={p.active ? "danger" : "plain"} title={p.active ? `Stop ${p.code}?` : `Start ${p.code} again?`}
                body={p.active ? "Nobody else can use it. Credit already given stays." : "Customers can use it again until its last day."} confirm={p.active ? "Stop code" : "Start code"} /></div>
            ) },
          ]} />
          <Pager page={promotions} path="/promotions" noun="code" values={query} />
        </section>
      </div>
    </>
  );
}
